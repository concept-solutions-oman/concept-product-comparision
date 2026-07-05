/** @odoo-module **/

import { PivotRenderer } from "@web/views/pivot/pivot_renderer";
import { patch } from "@web/core/utils/patch";
import { useService } from "@web/core/utils/hooks";

const { onMounted, onPatched } = owl;

patch(PivotRenderer.prototype, {
    setup() {
        super.setup();

        this._pcOrm = useService("orm");
        this._pcAction = useService("action");
        this._pcNotification = useService("notification");

        this._pcOrderIds = null;
        this._pcVendors = [];
        this._pcVendorsLoaded = false;

        // Try multiple context paths for Odoo 17
        try {
            if (this.env?.searchModel?.context?.comparison_order_ids) {
                this._pcOrderIds = this.env.searchModel.context.comparison_order_ids;
            } else if (this.env?.searchModel?.globalContext?.comparison_order_ids) {
                this._pcOrderIds = this.env.searchModel.globalContext.comparison_order_ids;
            } else if (this.env?.config?.context?.comparison_order_ids) {
                this._pcOrderIds = this.env.config.context.comparison_order_ids;
            } else if (this.props?.context?.comparison_order_ids) {
                this._pcOrderIds = this.props.context.comparison_order_ids;
            }
        } catch (e) {
            console.log("PurchaseComparison: context error", e);
        }

        onMounted(() => {
            if (this._pcOrderIds) this._pcSetupButtons();
        });
        onPatched(() => {
            if (this._pcOrderIds) this._pcSetupButtons();
        });
    },

    async _pcSetupButtons() {
        if (!this._pcOrderIds) return;

        try {
            const data = await this._pcOrm.call(
                "purchase.comparison",
                "get_comparison_data",
                [this._pcOrderIds]
            );
            this._pcVendors = data.vendors;
        } catch (e) {
            console.error("PurchaseComparison: vendor load error", e);
            return;
        }

        this._pcInjectButtons();
    },

    _pcInjectButtons() {
        const table = document.querySelector('.o_pivot table');
        if (!table) return;

        // Remove existing approve row
        const existing = table.querySelector('.o_pc_approve_row');
        if (existing) existing.remove();

        const tbody = table.querySelector('tbody');
        if (!tbody || !tbody.rows.length) return;

        // Match vendor order from pivot table headers
        const orderedVendors = [];
        const allThs = table.querySelectorAll('thead th');
        for (const th of allThs) {
            const text = (th.innerText || th.textContent || '').trim();
            const vendor = this._pcVendors.find(
                v => v.partner_name === text && !orderedVendors.includes(v)
            );
            if (vendor) {
                orderedVendors.push({ vendor: vendor, colspan: th.colSpan || 1 });
            }
        }

        if (!orderedVendors.length) return;

        const firstDataRow = tbody.rows[0];
        const firstCellColspan = firstDataRow.cells[0] ? (firstDataRow.cells[0].colSpan || 1) : 1;

        let vendorTotalColspan = 0;
        for (const ov of orderedVendors) {
            vendorTotalColspan += ov.colspan;
        }
        const totalDataCols = firstDataRow.cells.length - 1;
        const totalColColspan = totalDataCols - vendorTotalColspan;

        // Check if any order is already confirmed or cancelled
        const hasApproved = orderedVendors.some(ov => ['purchase', 'done'].includes(ov.vendor.order_state));

        const tr = document.createElement('tr');
        tr.className = 'o_pc_approve_row' + (this._pcShowLineApprove ? ' d-none' : '');

        const labelTd = document.createElement('td');
        labelTd.colSpan = firstCellColspan;
        labelTd.style.cssText = 'padding: 10px; font-weight: 600; background: #f9f5f8; border-top: 2px solid #714b67; position: relative;';

        // Tip icon
        const tipIcon = document.createElement('span');
        tipIcon.className = 'o_pc_tip_icon';
        tipIcon.innerHTML = '<i class="fa fa-info-circle"></i>';
        tipIcon.style.cssText = 'cursor: pointer; color: #714b67; font-size: 16px;';
        tipIcon.addEventListener('click', (e) => {
            e.stopPropagation();
            // Toggle tooltip
            let tooltip = document.querySelector('.o_pc_tip_popup');
            if (tooltip) {
                tooltip.remove();
                return;
            }
            tooltip = document.createElement('div');
            tooltip.className = 'o_pc_tip_popup';
            tooltip.innerHTML =
                '<b>How it works</b><br/>' +
                '• Click <b>Approve</b> on the vendor you want to select.<br/>' +
                '• That vendor\'s Purchase Order will be <b>confirmed</b>.<br/>' +
                '• All other vendors\' orders will be <b>cancelled</b> automatically.';
            labelTd.appendChild(tooltip);
            // Close on outside click
            const closeHandler = () => {
                tooltip.remove();
                document.removeEventListener('click', closeHandler);
            };
            setTimeout(() => document.addEventListener('click', closeHandler), 0);
        });
        labelTd.appendChild(tipIcon);
        tr.appendChild(labelTd);

        for (const { vendor, colspan } of orderedVendors) {
            const td = document.createElement('td');
            td.colSpan = colspan;
            td.className = 'text-center';
            td.style.cssText = 'padding: 10px 4px; background: #f9f5f8; border-top: 2px solid #714b67;';

            const btn = document.createElement('button');
            btn.style.cssText = 'font-weight: 600; padding: 6px 16px;';

            if (['purchase', 'done'].includes(vendor.order_state)) {
                // This vendor was approved
                btn.className = 'btn btn-success btn-sm o_pc_approve_btn';
                btn.innerHTML = '<i class="fa fa-check me-1"></i>Approved';
                btn.disabled = true;
            } else if (vendor.order_state === 'cancel') {
                // This vendor was cancelled
                btn.className = 'btn btn-danger btn-sm o_pc_approve_btn';
                btn.innerHTML = '<i class="fa fa-times me-1"></i>Cancelled';
                btn.disabled = true;
            } else {
                // Still pending - show approve button (only if no one else approved yet)
                btn.className = 'btn btn-success btn-sm o_pc_approve_btn';
                btn.innerHTML = '<i class="fa fa-check me-1"></i>Approve';
                btn.title = 'Approve ' + vendor.partner_name;
                btn.disabled = hasApproved;
                btn.addEventListener('click', () => this._pcApproveVendor(vendor));
            }

            td.appendChild(btn);
            tr.appendChild(td);
        }

        if (totalColColspan > 0) {
            const totalTd = document.createElement('td');
            totalTd.colSpan = totalColColspan;
            totalTd.style.cssText = 'background: #f9f5f8; border-top: 2px solid #714b67;';
            tr.appendChild(totalTd);
        }

        tbody.appendChild(tr);

        // Inject A by P toggle button in the header if it doesn't exist
        const buttonsArea = document.querySelector('.o_pivot_buttons') || document.querySelector('.o_cp_buttons');
        if (buttonsArea && !buttonsArea.querySelector('.o_pc_a_by_p_btn')) {
            const btn = document.createElement('button');
            btn.className = 'btn o_pc_a_by_p_btn ms-2 ' + (this._pcShowLineApprove ? 'btn-primary' : 'btn-secondary');
            btn.innerText = 'A by P';
            btn.title = 'Approve by Product';
            btn.addEventListener('click', () => {
                this._pcShowLineApprove = !this._pcShowLineApprove;
                if (!this._pcShowLineApprove) {
                    this._pcSelectedLines = []; // Clear selections on toggle off
                }
                btn.className = 'btn o_pc_a_by_p_btn ms-2 ' + (this._pcShowLineApprove ? 'btn-primary' : 'btn-secondary');
                this._pcInjectButtons();
            });
            buttonsArea.appendChild(btn);
            
            // Inject OK button
            const okBtn = document.createElement('button');
            okBtn.className = 'btn btn-success o_pc_a_by_p_ok_btn ms-2 d-none';
            okBtn.innerHTML = '<i class="fa fa-check me-1"></i>OK';
            okBtn.title = 'Confirm Selections';
            okBtn.addEventListener('click', () => {
                this._pcConfirmSelections();
            });
            buttonsArea.appendChild(okBtn);
        }
        
        this._pcSelectedLines = this._pcSelectedLines || [];
        
        // Show/hide OK button based on selection count
        const okBtn = buttonsArea ? buttonsArea.querySelector('.o_pc_a_by_p_ok_btn') : null;
        if (okBtn) {
            if (this._pcShowLineApprove && this._pcSelectedLines.length > 0) {
                okBtn.classList.remove('d-none');
            } else {
                okBtn.classList.add('d-none');
            }
        }

        // Cleanup old line buttons to prevent duplicates
        const oldLineBtns = table.querySelectorAll('.o_pc_line_approve_btn');
        oldLineBtns.forEach(b => b.remove());

        // Inject line-level approve buttons if toggled on
        if (this._pcShowLineApprove) {
            for (let i = 0; i < tbody.rows.length; i++) {
                const row = tbody.rows[i];
                // Skip the approve row we just added
                if (row.classList.contains('o_pc_approve_row')) continue;
                
                const headerCell = row.querySelector('th.o_pivot_header_cell_closed, th.o_pivot_header_cell_opened');
                // Skip Total row
                if (!headerCell || headerCell.innerText.trim() === 'Total') continue;

                const valueCells = Array.from(row.querySelectorAll('td.o_pivot_cell_value'));
                
                let cellIndex = 0;
                for (const { vendor, colspan } of orderedVendors) {
                    if (cellIndex < valueCells.length) {
                        const targetCell = valueCells[cellIndex];
                        const val = targetCell.innerText.trim();
                        // Only add button if there's a price
                        if (val && val !== '') {
                            const productName = headerCell.innerText.trim();
                            const isSelected = this._pcSelectedLines.some(s => s.productName === productName && s.vendor.partner_id === vendor.partner_id);

                            const btn = document.createElement('button');
                            btn.className = 'btn btn-sm mt-1 d-block mx-auto o_pc_line_approve_btn ' + (isSelected ? 'btn-danger' : 'btn-success');
                            btn.style.cssText = 'padding: 2px 8px; font-size: 0.8rem;';
                            btn.innerHTML = isSelected ? '<i class="fa fa-undo me-1"></i>Undo' : '<i class="fa fa-check me-1"></i>Approve';
                            
                            btn.addEventListener('click', (e) => {
                                e.stopPropagation();
                                if (isSelected) {
                                    // Remove from selection
                                    this._pcSelectedLines = this._pcSelectedLines.filter(s => !(s.productName === productName && s.vendor.partner_id === vendor.partner_id));
                                } else {
                                    // Remove any other vendor's selection for this product
                                    this._pcSelectedLines = this._pcSelectedLines.filter(s => s.productName !== productName);
                                    // Add to selection
                                    this._pcSelectedLines.push({ productName: productName, vendor: vendor });
                                }
                                this._pcInjectButtons(); // re-render to update colors and OK button
                            });
                            targetCell.appendChild(btn);
                        }
                    }
                    cellIndex += colspan;
                }
            }
        }
    },

    async _pcConfirmSelections() {
        if (!this._pcSelectedLines || this._pcSelectedLines.length === 0) return;
        
        const btns = document.querySelectorAll('.o_pc_approve_btn, .o_pc_line_approve_btn, .o_pc_a_by_p_ok_btn');
        btns.forEach(b => b.disabled = true);

        // Map selections for python
        const selections = this._pcSelectedLines.map(s => ({
            product_name: s.productName,
            order_id: s.vendor.order_id
        }));

        try {
            await this._pcOrm.call(
                "purchase.comparison",
                "approve_multiple_product_lines",
                [selections, this._pcOrderIds]
            );
            this._pcNotification.add(
                "Successfully approved " + selections.length + " product line(s).",
                { type: "success" }
            );
            this._pcSelectedLines = []; // clear selections
            await this._pcSetupButtons();
        } catch (e) {
            this._pcNotification.add("Error: " + (e.message || e), { type: "danger" });
            btns.forEach(b => b.disabled = false);
        }
    },

    async _pcApproveVendor(vendor) {
        const btns = document.querySelectorAll('.o_pc_approve_btn, .o_pc_line_approve_btn');
        btns.forEach(b => b.disabled = true);

        try {
            await this._pcOrm.call(
                "purchase.comparison",
                "approve_vendor",
                [vendor.order_id, this._pcOrderIds]
            );
            this._pcNotification.add(
                "Approved " + vendor.partner_name + "'s order (" + vendor.order_name + "). Other orders have been cancelled.",
                { type: "success" }
            );
            await this._pcSetupButtons();
        } catch (e) {
            this._pcNotification.add("Error: " + (e.message || e), { type: "danger" });
            btns.forEach(b => b.disabled = false);
        }
    },

    async _pcApproveProductLine(productName, vendor) {
        const btns = document.querySelectorAll('.o_pc_approve_btn, .o_pc_line_approve_btn');
        btns.forEach(b => b.disabled = true);

        try {
            await this._pcOrm.call(
                "purchase.comparison",
                "approve_product_line",
                [vendor.order_id, productName, this._pcOrderIds]
            );
            this._pcNotification.add(
                "Approved " + productName + " for " + vendor.partner_name + ".",
                { type: "success" }
            );
            await this._pcSetupButtons();
        } catch (e) {
            this._pcNotification.add("Error: " + (e.message || e), { type: "danger" });
            btns.forEach(b => b.disabled = false);
        }
    },
});
