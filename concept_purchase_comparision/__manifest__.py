{
    'name': 'Compare Multiple Purchase Orders',
    'version': '17.0.1.0.0',
    'category': 'Purchases',
    'summary': 'Compare multiple purchase orders from different vendors',
    'description': """
        This module allows you to compare multiple purchase orders (RFQs) from different vendors.
        Features:
        - Comparison via List View & Wizard
        - Detailed Purchase Order Line Comparison
        - Enhanced Data Visualization (Pivot, Graph, Pie, Line Charts)
    """,
    'depends': ['purchase'],
    'data': [
        'security/ir.model.access.csv',
        'wizard/compare_purchase_order_wizard_views.xml',
    ],
    'assets': {
        'web.assets_backend': [
            'concept_purchase_comparision/static/src/css/purchase_comparison.css',
            'concept_purchase_comparision/static/src/js/purchase_comparison_action.js',
        ],
    },
    'installable': True,
    'application': False,
    'license': 'LGPL-3',
}
