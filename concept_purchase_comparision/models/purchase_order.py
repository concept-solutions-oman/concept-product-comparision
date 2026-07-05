from odoo import models, fields, api


class PurchaseOrder(models.Model):
    _inherit = 'purchase.order'

    compared_po_id = fields.Many2one('purchase.order', string='Compared PO', readonly=True)

    @api.model
    def read_group(self, domain, fields, groupby, offset=0, limit=None, orderby=False, lazy=True):
        result = super().read_group(domain, fields, groupby, offset=offset, limit=limit, orderby=orderby, lazy=lazy)
        if groupby and groupby[0] == 'state':
            result = [r for r in result if r.get('state') != 'cancel']
        return result
