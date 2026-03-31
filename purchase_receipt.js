frappe.ui.form.on('Purchase Receipt', {
    onload: async function (frm) {
        // Skip item filtering if document is submitted
        if (frm.doc.docstatus === 1) {
            console.log("Document is submitted, skipping item filtering.");
            return;
        }

        // Filter for custom_group_warehouse (main field and child table)
        frm.set_query("custom_group_warehouse", function () {
            return {
                filters: {
                    "is_group": 1
                }
            };
        });

        frm.fields_dict["items"].grid.get_field("custom_group_warehouse").get_query = function () {
            return {
                filters: {
                    "is_group": 1
                }
            };
        };

        // Filter for custom_group_warehousee
        frm.set_query("custom_group_warehousee", function () {
            return {
                filters: {
                    "is_group": 1
                }
            };
        });

        // Filter for set_warehouse based on custom_group_warehousee
        frm.set_query("set_warehouse", function () {
            return {
                filters: {
                    'parent_warehouse': frm.doc.custom_group_warehousee,
                    "is_group": 0
                }
            };
        });

        // Filter for warehouse based on custom_group_warehouse
        frm.fields_dict["items"].grid.get_field("warehouse").get_query = function (doc, cdt, cdn) {
            let row = locals[cdt][cdn];
            return {
                filters: {
                    "parent_warehouse": row.custom_group_warehouse,
                    "is_group": 0
                }
            };
        };

        // Filter for custom_cc (LOB)
        frm.set_query("custom_cc", function () {
            return {
                filters: {
                    "is_group": 1
                }
            };
        });

        // Filter for segment based on custom_cc
        frm.set_query("segment", function () {
            return {
                filters: {
                    'parent_segment': frm.doc.custom_cc,
                    "is_group": 0,
                    "disable": 0
                }
            };
        });

        // Item filtering based on Purchase Order quantities
        let promises = [];
        let items_to_keep = [];

        for (let item of frm.doc.items) {
            // Initialize remaining_po_qty to 0 for items without PO
            // item.remaining_po_qty = item.remaining_po_qty || 0;
            item.remaining_po_qty = item.purchase_order ? (item.remaining_po_qty || 0) : null;
            // Comment
            if (frm.doc.inter_company_reference && !item.purchase_order) {
                items_to_keep.push(item);
                continue;
            }

            if (item.purchase_order && item.item_code) {
                let po_check_promise = frappe.db.get_doc("Purchase Order", item.purchase_order)
                    .then(async po_doc => {
                        if (po_doc && po_doc.items) {
                            let po_item = po_doc.items.find(po_item =>
                                po_item.item_code === item.item_code &&
                                (!item.purchase_order_item || po_item.name === item.purchase_order_item)
                            );

                            if (po_item) {
                                let pr_items_res = await frappe.call({
                                    method: "mr_updatebutton.mr_close.get_pr_items",
                                    args: {
                                        purchase_order: item.purchase_order,
                                        item_code: item.item_code,
                                        current_doc: frm.doc.name,
                                        purchase_order_item: item.purchase_order_item,
                                    }
                                });

                                console.log(`pr_items_res for ${item.item_code}:`, pr_items_res);

                                let pr_items_list = pr_items_res.message || [];
                                let draft_qty = 0;
                                let submitted_qty = 0;

                                pr_items_list.forEach(pr_item => {
                                    if (pr_item.parent !== frm.doc.name) {
                                        if (pr_item.docstatus === 0) {
                                            draft_qty += parseFloat(pr_item.qty) || 0;
                                        } else if (pr_item.docstatus === 1) {
                                            submitted_qty += parseFloat(pr_item.qty) || 0;
                                        }
                                    }
                                });

                                let total_pr_qty = draft_qty + submitted_qty;
                                let remaining_qty = parseFloat(po_item.qty) - total_pr_qty;

                                console.log(`Item ${item.item_code} | PO Qty: ${po_item.qty} | Already PR: ${submitted_qty} | Draft: ${draft_qty} | Remaining: ${remaining_qty} | Current Qty: ${item.qty}`);

                                if (remaining_qty >= 0) {
                                    item.original_po_qty = parseFloat(po_item.qty);
                                    item.already_received_qty = total_pr_qty;
                                    item.remaining_po_qty = remaining_qty;

                                    if (frm.is_new()) {
                                        item.qty = remaining_qty;
                                    }

                                    items_to_keep.push(item);
                                } else {
                                    console.warn(`Removing item ${item.item_code} due to negative or zero remaining qty (${remaining_qty}).`);
                                }
                            } else {
                                console.warn(`No matching PO item found for ${item.item_code}. Keeping item without PO validation.`);
                                items_to_keep.push(item);
                            }
                        } else {
                            console.warn(`No valid PO found for ${item.purchase_order}. Keeping item without PO validation.`);
                            items_to_keep.push(item);
                        }
                    })
                    .catch(err => {
                        console.error(`Error validating Purchase Order quantities for ${item.item_code}:`, err);
                        items_to_keep.push(item); // Keep item even if PO check fails
                    });

                promises.push(po_check_promise);
            } else {
                console.log(`No PO for item ${item.item_code}. Keeping item without PO validation.`);
                items_to_keep.push(item);
            }
        }

        await Promise.all(promises);

        frm.doc.items = items_to_keep;
        frm.refresh_field("items");
        console.log("Items after filtering:", frm.doc.items);
    },

    refresh: function (frm) {
        // Update items table with segment and custom_cc values
        if (frm.doc.segment) {
            frm.doc.items.forEach(function (item) {
                item.segment = frm.doc.segment;
            });
        }

        if (frm.doc.custom_cc) {
            frm.doc.items.forEach(function (item) {
                item.custom_parent_cost_centre = frm.doc.custom_cc;
            });
        }

        frm.refresh_field('items');
    },

    custom_group_warehousee: function (frm) {
        // Propagate custom_group_warehousee to items table
        let group_warehouse = frm.doc.custom_group_warehousee;
        frm.doc.items.forEach(function (item) {
            item.custom_group_warehouse = group_warehouse;
        });
        frm.refresh_field('items');

        // Update set_warehouse filter when custom_group_warehousee changes
        frm.set_query("set_warehouse", function () {
            return {
                filters: {
                    'parent_warehouse': frm.doc.custom_group_warehousee,
                    "is_group": 0
                }
            };
        });
    },

    cost_center: function (frm) {
        // Propagate cost_center to items table
        let cost_center = frm.doc.cost_center;
        frm.doc.items.forEach(function (item) {
            item.cost_center = cost_center;
        });
        frm.refresh_field('items');
    },

    segment: function (frm) {
        // Propagate segment to items table
        let segment = frm.doc.segment;
        frm.doc.items.forEach(function (item) {
            item.segment = segment;
        });
        frm.refresh_field('items');
    },

    custom_cc: function (frm) {
        // Propagate custom_cc to items table
        let custom_cc = frm.doc.custom_cc;
        frm.doc.items.forEach(function (item) {
            item.custom_parent_cost_centre = custom_cc;
        });
        frm.refresh_field('items');

        // Update segment filter when custom_cc changes
        frm.set_query("segment", function () {
            return {
                filters: {
                    'parent_segment': frm.doc.custom_cc,
                    "is_group": 0,
                    "disable": 0
                }
            };
        });
    },

    item_group: function (frm) {
        // Update set_warehouse and segment filters when item_group changes
        frm.set_query("set_warehouse", function () {
            return {
                filters: {
                    'parent_warehouse': frm.doc.custom_group_warehousee,
                    "is_group": 0
                }
            };
        });

        frm.set_query("segment", function () {
            return {
                filters: {
                    'parent_segment': frm.doc.custom_cc,
                    "is_group": 0,
                    "disable": 0
                }
            };
        });

        console.log("item_group changed, queries set for set_warehouse and segment fields");
    },

    validate: async function (frm) {

        // ✅ Block direct PR - atleast one item must have PO or Delivery Note
        let has_po = frm.doc.items.some(item => item.purchase_order);
        let has_dn = frm.doc.inter_company_reference;

        if (!has_po && !has_dn) {
            frappe.throw(__('Direct Purchase Receipt is not allowed. Please create Purchase Order.'));
            return;
        }

        // ✅ Auto recalculate remaining_po_qty if onload async fetch not complete
        for (let item of frm.doc.items) {
            if (item.purchase_order && item.remaining_po_qty === undefined) {
                let po_doc = await frappe.db.get_doc("Purchase Order", item.purchase_order);
                if (po_doc && po_doc.items) {
                    let po_item = po_doc.items.find(p =>
                        p.item_code === item.item_code &&
                        (!item.purchase_order_item || p.name === item.purchase_order_item)
                    );
                    if (po_item) {
                        let res = await frappe.call({
                            method: "mr_updatebutton.mr_close.get_pr_items",
                            args: {
                                purchase_order: item.purchase_order,
                                item_code: item.item_code,
                                current_doc: frm.doc.name,
                                purchase_order_item: item.purchase_order_item,
                            }
                        });
                        let pr_items_list = res.message || [];
                        let draft_qty = 0, submitted_qty = 0;
                        pr_items_list.forEach(pr_item => {
                            if (pr_item.parent !== frm.doc.name) {
                                if (pr_item.docstatus === 0) draft_qty += parseFloat(pr_item.qty) || 0;
                                else if (pr_item.docstatus === 1) submitted_qty += parseFloat(pr_item.qty) || 0;
                            }
                        });
                        item.remaining_po_qty = parseFloat(po_item.qty) - (draft_qty + submitted_qty);
                        item.original_po_qty = parseFloat(po_item.qty);
                    }
                }
            }
        }

        // Fetch DN doc once if inter_company_reference exists
        let dn_doc = null;
        if (frm.doc.inter_company_reference) {
            dn_doc = await frappe.db.get_doc("Delivery Note", frm.doc.inter_company_reference);
        }
        let validation_failed = false;
        let over_qty_issues = [];
        let promises = [];

        // Quantity, Fixed Asset, and Serial/Batch No validation
        frm.doc.items.forEach(item => {
            console.log(`Validating item ${item.item_code}: qty=${item.qty}, remaining_po_qty=${item.remaining_po_qty}`);
            // comment
            if (frm.doc.inter_company_reference && !item.purchase_order) {
                // ✅ Validate qty against DN qty
                if (dn_doc) {
                    let dn_item = dn_doc.items.find(i => i.name === item.delivery_note_item);
                    if (dn_item && parseFloat(item.qty) > parseFloat(dn_item.qty)) {
                        over_qty_issues.push(`Row ${item.idx}: Quantity (${item.qty}) exceeds the Delivery Note quantity (${dn_item.qty})`);
                    }
                }
                return; // ← continue ki jagah return
            }


            // Quantity validation
            if (item.remaining_po_qty != null && parseFloat(item.qty) > parseFloat(item.remaining_po_qty)) {
                over_qty_issues.push(`Row ${item.idx}: Quantity (${item.qty}) exceeds the remaining PO quantity (${item.remaining_po_qty})`);
            }

            // Fixed Asset and Serial/Batch No validation
            promises.push(
                frappe.db.get_doc("Item", item.item_code).then(doc => {
                    if (doc.is_fixed_asset && !item.asset_location) {
                        frappe.msgprint({
                            title: __('Validation Error'),
                            message: __('Item {0} is a Fixed Asset, but Asset Location is not specified.', [item.item_code]),
                            indicator: 'red'
                        });
                        validation_failed = true;
                    }
                    if ((doc.has_serial_no || doc.has_batch_no) && !item.serial_no && !item.batch_no) {
                        frappe.msgprint({
                            title: __('Validation Error'),
                            message: __('Serial No / Batch No are mandatory for Item {0}', [item.item_code]),
                            indicator: 'red'
                        });
                        validation_failed = true;
                    }
                }).catch(err => {
                    console.error(`Error validating item ${item.item_code}:`, err);
                    validation_failed = true;
                })
            );
        });

        // Group node warehouse validation
        let group_warehouses = [];
        let warehouse_promises = frm.doc.items.map(row =>
            frappe.db.get_value('Warehouse', row.warehouse, 'is_group')
                .then(r => {
                    if (r && r.message && r.message.is_group === 1) {
                        group_warehouses.push(row.warehouse);
                    }
                }).catch(err => {
                    console.error(`Error validating warehouse ${row.warehouse}:`, err);
                })
        );

        promises.push(...warehouse_promises);

        await Promise.all(promises);

        if (over_qty_issues.length) {
            console.log("Quantity validation errors:", over_qty_issues);
            frappe.throw(over_qty_issues.join("<br>"));
        }

        if (group_warehouses.length > 0) {
            console.log("Group warehouse errors:", group_warehouses);
            frappe.throw(__(' Group node warehouse is not allowed to select for transactions: ') + group_warehouses.join(', '));
        }

        if (validation_failed) {
            console.log("Validation failed due to Fixed Asset or Serial/Batch No errors");
            frappe.validated = false;
            frappe.throw(__('Please resolve all errors before submitting.'));
        }
    }
});

frappe.ui.form.on('Purchase Receipt', {
    refresh(frm) {
        hide_financial_data(frm);
    },
    onload_post_render(frm) {
        hide_financial_data(frm);
    }
});

function hide_financial_data(frm) {
    const allowed_roles = [
        "Accounts Manager",
        "Stock User",
        "Item Manager",
        "Purchase Manager",
        "Main Store",
        "Accounts User",
        "Stock Manager",
        "System Manager",
        "HR Manager",
        "Purchase User",
        "IT Purchase",
        "Administrator"
    ];
    if (allowed_roles.some(role => frappe.user.has_role(role))) {
        return;
    }

    // Inject CSS immediately — hides columns before grid even renders
    const hidden_columns = [
        "price_list_rate", "base_price_list_rate",
        "rate", "base_rate",
        "amount", "base_amount",
        "net_rate", "net_amount",
        "base_net_rate", "base_net_amount",
        "discount_percentage", "discount_amount",
        "distributed_discount_amount", "taxable_value"
    ];

    const col_selectors = hidden_columns
        .map(f => `[data-fieldname="${f}"]`)
        .join(", ");

    const css = `
        /* Hide financial columns instantly */
        ${col_selectors} { display: none !important; }

        /* Hide totals section */
        [data-fieldname="total"],
        [data-fieldname="net_total"],
        [data-fieldname="base_total"],
        [data-fieldname="base_net_total"],
        [data-fieldname="grand_total"],
        [data-fieldname="base_grand_total"],
        [data-fieldname="rounded_total"],
        [data-fieldname="base_rounded_total"],
        [data-fieldname="total_taxes_and_charges"],
        [data-fieldname="base_total_taxes_and_charges"],
        [data-fieldname="discount_amount"],
        [data-fieldname="additional_discount_percentage"],
        [data-fieldname="in_words"],
        [data-fieldname="base_in_words"],
        [data-fieldname="gst_breakup_table"],
        [data-fieldname="other_charges_calculation"],
        [data-fieldname="taxes"] { display: none !important; }

        /* Hide Print button */
        .menu-btn-group .btn:contains("Print"),
        .dropdown-item:contains("Print") { display: none !important; }
    `;

    if (!document.getElementById("hide-financial-css")) {
        const style = document.createElement("style");
        style.id = "hide-financial-css";
        style.innerHTML = css;
        document.head.appendChild(style);
    }

    // Also apply via Frappe API (ensures proper state for form logic)
    hidden_columns.forEach(field => {
        frm.fields_dict.items.grid.update_docfield_property(field, "hidden", 1);
        frm.fields_dict.items.grid.set_column_disp(field, false);
    });
    frm.refresh_field("items");

    const main_fields = [
        "total", "net_total", "base_total", "base_net_total",
        "grand_total", "base_grand_total",
        "rounded_total", "base_rounded_total",
        "total_taxes_and_charges", "base_total_taxes_and_charges",
        "discount_amount", "additional_discount_percentage",
        "in_words", "base_in_words"
    ];

    main_fields.forEach(field => {
        frm.set_df_property(field, "hidden", 1);
        frm.toggle_display(field, false);
    });

    frm.set_df_property("gst_breakup_table", "hidden", 1);
    frm.toggle_display("taxes", false);

    // Hide Print button via DOM as fallback
    setTimeout(() => {
        frm.page.wrapper.find('.menu-btn-group .btn:contains("Print")').hide();
        frm.page.wrapper.find('.dropdown-item:contains("Print")').hide();
    }, 30);
}


