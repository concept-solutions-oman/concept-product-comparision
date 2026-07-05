from odoo import models, fields, api
from odoo.exceptions import UserError

class ComparePurchaseOrderWizard(models.TransientModel):
    _name = 'compare.purchase.order.wizard'
    _description = 'Compare Purchase Orders Wizard'

    purchase_order_ids = fields.Many2many('purchase.order', string='Purchase Orders')

    @api.model
    def default_get(self, fields):
        res = super(ComparePurchaseOrderWizard, self).default_get(fields)
        active_ids = self.env.context.get('active_ids', [])
        if active_ids:
            # Filter orders that are in 'sent' state
            valid_orders = self.env['purchase.order'].browse(active_ids).filtered(lambda po: po.state == 'sent')
            res['purchase_order_ids'] = [(6, 0, valid_orders.ids)]
        return res

    def action_compare_purchase_orders(self):
        self.ensure_one()
        
        # Validation: Ensure all selected orders are in 'sent' state
        if any(order.state != 'sent' for order in self.purchase_order_ids):
            raise UserError("You can only compare Purchase Orders in 'RFQ Sent' state.")

        tree_view_id = self.env.ref('concept_purchase_comparision.view_purchase_comparison_tree').id
        pivot_view_id = self.env.ref('concept_purchase_comparision.view_purchase_comparison_pivot').id
        graph_view_id = self.env.ref('concept_purchase_comparision.view_purchase_comparison_graph').id
        search_view_id = self.env.ref('concept_purchase_comparision.view_purchase_comparison_search').id

        return {
            'name': 'Compare Purchase Orders',
            'type': 'ir.actions.act_window',
            'res_model': 'purchase.comparison',
            'view_mode': 'pivot,tree,graph',
            'views': [[pivot_view_id, 'pivot'], [tree_view_id, 'tree'], [graph_view_id, 'graph']],
            'search_view_id': [search_view_id, 'search'],
            'domain': [('order_id', 'in', self.purchase_order_ids.ids)],
            'context': {
                'search_default_groupby_product': 1,
                'create': False,
                'edit': False,
                'comparison_order_ids': self.purchase_order_ids.ids,
            },
        }
