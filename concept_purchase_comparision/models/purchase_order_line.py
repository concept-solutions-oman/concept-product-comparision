from odoo import models, fields, api

class PurchaseOrderLine(models.Model):
    _inherit = 'purchase.order.line'

    partner_id = fields.Many2one('res.partner', related='order_id.partner_id', string='Vendor', store=True, readonly=True)
