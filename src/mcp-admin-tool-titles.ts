/**
 * #932, #935: what Agent access and Change history call each administrator
 * write tool. A plain table, so the pages that show it don't load the tools;
 * a test keeps it equal to the tools' own titles.
 */
export const ADMIN_CHANGE_TITLES: Record<string, string> = {
  admin_record_payment: "Record a payment",
  admin_record_refund: "Record a refund",
  admin_reverse_payment: "Reverse a payment recorded by mistake",
  admin_void_invoice: "Void an invoice",
  admin_send_invoice_email: "Send an invoice email",
  admin_mark_invoice_sent: "Mark an invoice as sent",
  admin_propose_course_billing: "Propose course billing",
  admin_end_course_plan: "Withdraw a proposal or cancel an agreement",
  admin_generate_due_invoices: "Generate due invoices",
  admin_archive_student: "Archive a student",
  admin_unarchive_student: "Unarchive a student",
  admin_rename_student: "Rename a student",
  admin_give_coach_role: "Give the Coach role",
  admin_remove_coach_role: "Remove the Coach role",
  admin_set_student_coaches: "Set a student's coaches",
  admin_set_hourly_rate: "Set a student's hourly rate",
  admin_set_billing_period: "Set a student's billing period",
  admin_set_billing_item: "Set a student's billing item",
  admin_set_student_billing_details: "Set a student's billing details",
  admin_set_period_open: "Open or close a billing period",
  admin_change_hours: "Change a student's hours",
  admin_return_hours: "Return requested hours",
  admin_issue_hours_invoice: "Issue the invoice for requested hours",
  admin_issue_invoice_from_draft: "Issue an invoice from a saved draft",
  admin_save_coaching_terms: "Save coaching terms",
  admin_record_agreed_change: "Record an agreed change",
  admin_issue_terms_invoice: "Issue the coaching terms invoice",
  admin_take_support_request: "Answer a support request myself",
  admin_acknowledge_support_request: "Acknowledge a support request",
  admin_reply_to_support_request: "Reply to a support request",
  admin_add_support_note: "Add an internal support note",
  admin_resolve_support_request: "Resolve a support request",
  admin_mark_support_request_outside_support:
    "Mark a support request outside current support",
  admin_revoke_support_assignment: "Revoke a support assignment",
  admin_send_invoice_reminder: "Send a payment reminder",
};
