/**
 * @file services/finance.hooks.js
 * @description Extension-point registry for finance.service.js. This lets
 * later-landing modules (e.g. the WP-2.1 Discounts/Organizations package)
 * plug behaviour into billForEnrollment() without ever editing
 * finance.service.js again — they simply assign a resolver function onto
 * this mutable object during their own module init.
 *
 * When a hook is left null (the default), finance.service.js must treat it
 * as a complete no-op so billing behaves exactly as it did before this
 * extension-point package existed.
 */

/**
 * discountResolver, when registered, computes the discount to apply to the
 * gross tuition amount for a single enrollment-billing pass.
 *
 * @type {null | ((ctx: { studentId: number, feeCategoryId: number, semesterId: number, grossAmount: number }) => Promise<{ discountAmount: number, studentDiscountId: number|null }>)}
 */
export const financeHooks = {
  discountResolver: null,
};

export default financeHooks;
