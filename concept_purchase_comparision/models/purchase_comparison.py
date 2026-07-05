from odoo import tools
from odoo import models, fields, api

class PurchaseComparison(models.Model):
    _name = 'purchase.comparison'
    _description = 'Purchase Comparison Report'
    _auto = False
    _rec_name = 'product_id'

    order_id = fields.Many2one('purchase.order', string='Purchase Order', readonly=True)
    partner_id = fields.Many2one('res.partner', string='Vendor', readonly=True)
    product_id = fields.Many2one('product.product', string='Product', readonly=True)
    price_unit = fields.Float(string='Unit Price', group_operator='avg', readonly=True)
    product_qty = fields.Float(string='Quantity', readonly=True)
    price_subtotal = fields.Float(string='Subtotal', readonly=True)
    currency_id = fields.Many2one('res.currency', string='Currency', readonly=True)

    def init(self):
        tools.drop_view_if_exists(self.env.cr, self._table)
        self.env.cr.execute("""
            CREATE OR REPLACE VIEW %s AS (
                SELECT
                    l.id as id,
                    l.order_id as order_id,
                    l.partner_id as partner_id,
                    l.product_id as product_id,
                    l.price_unit as price_unit,
                    l.product_qty as product_qty,
                    l.price_subtotal as price_subtotal,
                    l.currency_id as currency_id
                FROM
                    purchase_order_line l
            )
        """ % self._table)

    @api.model
    def get_comparison_data(self, order_ids):
        """Return structured comparison data for the custom OWL component."""
        orders = self.env['purchase.order'].browse(order_ids)
        
        # Build vendor list
        vendors = []
        vendor_order_map = {}
        for order in orders:
            vendors.append({
                'partner_id': order.partner_id.id,
                'partner_name': order.partner_id.name,
                'order_id': order.id,
                'order_name': order.name,
                'order_state': order.state,
            })
            vendor_order_map[order.partner_id.id] = order.id
        
        # Build product list and price matrix
        products = []
        product_ids_seen = set()
        price_matrix = {}
        qty_matrix = {}
        subtotal_matrix = {}
        
        for order in orders:
            for line in order.order_line:
                pid = line.product_id.id
                vid = order.partner_id.id
                
                if pid not in product_ids_seen:
                    product_ids_seen.add(pid)
                    products.append({
                        'product_id': pid,
                        'product_name': line.product_id.display_name,
                    })
                
                if pid not in price_matrix:
                    price_matrix[pid] = {}
                    qty_matrix[pid] = {}
                    subtotal_matrix[pid] = {}
                
                price_matrix[pid][vid] = line.price_unit
                qty_matrix[pid][vid] = line.product_qty
                subtotal_matrix[pid][vid] = line.price_subtotal
        
        # Compute totals per vendor
        vendor_totals = {}
        for vendor in vendors:
            vid = vendor['partner_id']
            total = sum(
                subtotal_matrix.get(pid, {}).get(vid, 0.0)
                for pid in product_ids_seen
            )
            vendor_totals[vid] = total
        
        return {
            'vendors': vendors,
            'products': products,
            'price_matrix': {str(k): {str(vk): vv for vk, vv in v.items()} for k, v in price_matrix.items()},
            'qty_matrix': {str(k): {str(vk): vv for vk, vv in v.items()} for k, v in qty_matrix.items()},
            'subtotal_matrix': {str(k): {str(vk): vv for vk, vv in v.items()} for k, v in subtotal_matrix.items()},
            'vendor_totals': {str(k): v for k, v in vendor_totals.items()},
        }

    @api.model
    def approve_vendor(self, order_id, comparison_order_ids):
        """Approve one vendor's PO and cancel all other POs."""
        approved_order = self.env['purchase.order'].browse(order_id)
        
        # Confirm the selected order
        if approved_order.state in ['draft', 'sent', 'to approve']:
            approved_order.button_confirm()
        
        # Cancel remaining orders
        orders_to_cancel = self.env['purchase.order'].browse(comparison_order_ids).filtered(
            lambda o: o.id != approved_order.id and o.state not in ['cancel', 'purchase', 'done']
        )
        if orders_to_cancel:
            for order in orders_to_cancel:
                order.write({'compared_po_id': approved_order.id})
                order.message_post(body="This order has been cancelled based on comparison with %s." % approved_order.name)
            orders_to_cancel.button_cancel()
        
        return True

    @api.model
    def approve_product_line(self, order_id, product_name, comparison_order_ids):
        """Approve a specific product line and split it into a new draft PO."""
        order = self.env['purchase.order'].browse(order_id)
        
        target_lines = order.order_line.filtered(lambda l: l.product_id.display_name == product_name or l.name == product_name)
        if not target_lines:
            target_lines = order.order_line.filtered(lambda l: product_name in l.product_id.display_name or product_name in l.name)
            
        if not target_lines:
            raise ValueError("Product '%s' not found on order %s" % (product_name, order.name))
            
        product_ids = target_lines.mapped('product_id').ids
        
        # 1. Duplicate PO and isolate selected lines
        new_order = order.copy()
        lines_to_remove = new_order.order_line.filtered(lambda l: l.product_id.id not in product_ids)
        lines_to_remove.unlink()
        
        # 2. Cancel original PO instead of unlinking lines
        order.button_cancel()
        order.message_post(body="Product %s was approved. Original order cancelled and approved products moved to new Draft PO: %s" % (product_name, new_order.name))
        new_order.message_post(body="This order was created by approving %s from %s" % (product_name, order.name))
        
        # 3. Handle alternative lines from other POs without unlinking
        # If we shouldn't change original records, we'll just log a message on them
        alt_orders = self.env['purchase.order'].browse(comparison_order_ids).filtered(lambda o: o.id != order.id)
        for alt_order in alt_orders:
            alt_lines = alt_order.order_line.filtered(lambda l: l.product_id.id in product_ids)
            if alt_lines:
                alt_order.message_post(body="Product %s was approved on another order (%s). This order remains unchanged." % (product_name, order.name))
                
        return True

    @api.model
    def approve_multiple_product_lines(self, selections, comparison_order_ids):
        """Batch approve multiple product lines. Selections is a list of dicts:
           [{'order_id': id, 'product_name': str}, ...]
        """
        # Group by order_id
        order_groups = {}
        all_approved_product_ids = set()
        
        for sel in selections:
            oid = sel.get('order_id')
            pname = sel.get('product_name')
            if oid not in order_groups:
                order_groups[oid] = []
            order_groups[oid].append(pname)
            
        # Process each winning vendor order
        processed_order_ids = []
        for order_id, product_names in order_groups.items():
            order = self.env['purchase.order'].browse(order_id)
            target_lines = self.env['purchase.order.line']
            
            for pname in product_names:
                lines = order.order_line.filtered(lambda l: l.product_id.display_name == pname or l.name == pname)
                if not lines:
                    lines = order.order_line.filtered(lambda l: pname in l.product_id.display_name or pname in l.name)
                target_lines |= lines
                
            if not target_lines:
                continue
                
            product_ids = target_lines.mapped('product_id').ids
            all_approved_product_ids.update(product_ids)
            
            # Duplicate PO
            new_order = order.copy()
            
            # Clean up new PO
            lines_to_remove = new_order.order_line.filtered(lambda l: l.product_id.id not in product_ids)
            lines_to_remove.unlink()
            
            # Cancel original PO instead of unlinking
            if order.state not in ['cancel', 'done']:
                order.button_cancel()
            processed_order_ids.append(order.id)
            
            product_names_str = ", ".join(product_names)
            order.message_post(body="Approved products (%s) moved to new Draft PO: %s. Order cancelled." % (product_names_str, new_order.name))
            new_order.message_post(body="This order was created by approving lines from %s" % order.name)
            
        # Cancel all other original POs that were part of the comparison
        all_orders = self.env['purchase.order'].browse(comparison_order_ids)
        for alt_order in all_orders:
            if alt_order.id not in processed_order_ids and alt_order.state not in ['cancel', 'done']:
                alt_order.button_cancel()
                alt_order.message_post(body="This order was cancelled because products were approved on other orders.")
                    
        return True
