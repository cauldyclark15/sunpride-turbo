/** Review messages are shared by office reads and phone projections without importing writers. */
export const REVIEW_REASONS = /** @type {Record<string,string>} */ ({
  mcp_required:
    "Salesman has no approved coverage plan for the order's month. Approve the plan for that month before retrying.",
  missing_price: "Missing price",
  unknown_store: "Unknown store (no accounting customer linked)",
  store_not_set_up: "Store's selling list is not set up",
  product_not_listed: "Product was not on the store's list that day",
  product_unavailable: "Product is no longer available for selling",
  unit_not_set_up: "Product unit is not set up for selling",
  bad_quantity: "Quantity cannot be booked in this unit",
  amount_too_large: "Order amount is too large to book",
  discount_authority: "Promotion discount needs finance approval",
  person_inactive: "The person who took the order is no longer active",
  wrong_time: "Order time is outside the visit",
  already_captured: "Already captured",
  visit_unavailable: "Visit not available",
  bad_phone_record:
    "Phone order record is incomplete; ask the salesperson to resend it",
});

/** ApiError codes the capture path raises without a refusal-specific reviewCode. */
const CODE_REVIEW = /** @type {Record<string,string>} */ ({
  out_of_scope: "person_inactive",
  forbidden: "person_inactive",
  wrong_date: "wrong_time",
  idempotency_conflict: "already_captured",
  authority_required: "discount_authority",
  price_unknown: "missing_price",
  mcp_required: "mcp_required",
});

/** Classify structured refusal facts, never message wording.
 * @param {import('../../core/errors.js').ApiError & {reviewCode?:string}} e @returns {string} */
export function reviewCodeOf(e) {
  if (e.reviewCode && REVIEW_REASONS[e.reviewCode]) return e.reviewCode;
  return CODE_REVIEW[e.code] ?? "needs_review";
}

/** Older generic rows retain the general message until retried.
 * @param {string|null|undefined} code */
export const reviewReason = (code) =>
  (code && REVIEW_REASONS[code]) ||
  "Captured order needs selling setup or authorization review; the original phone evidence is retained.";
