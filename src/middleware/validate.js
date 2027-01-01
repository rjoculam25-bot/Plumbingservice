const { validationResult, body, param, query } = require("express-validator");

/**
 * Runs after a set of express-validator chains and turns any failures into a
 * single 400 response. Put it last in the middleware array:
 *
 *   router.post("/", loginRules, validate, ctrl.login)
 *
 * The response shape is deliberately stable so the frontend can map errors back
 * onto individual form fields:
 *   { error: "Validation failed", details: [{ field, message }] }
 */
function validate(req, res, next) {
  const result = validationResult(req);
  if (result.isEmpty()) return next();

  const details = result.array().map((e) => ({
    field: e.path || e.param,
    message: e.msg,
  }));

  return res.status(400).json({
    error: details[0]?.message || "Validation failed",
    details,
  });
}

// ---------------------------------------------------------------------------
// Reusable field rules
// ---------------------------------------------------------------------------

const email = () =>
  body("email")
    .isEmail()
    .withMessage("Enter a valid email address")
    .normalizeEmail()
    .isLength({ max: 254 })
    .withMessage("Email address is too long");

/**
 * Password policy. Length is doing most of the work here — NIST SP 800-63B
 * advises favouring length over forced character-class rules, but a single
 * class requirement still filters out the worst "password"-style choices.
 */
const password = (field = "password") =>
  body(field)
    .isString()
    .isLength({ min: 10 })
    .withMessage("Password must be at least 10 characters")
    .isLength({ max: 128 })
    .withMessage("Password must be under 128 characters")
    .matches(/[a-zA-Z]/)
    .withMessage("Password must contain at least one letter")
    .matches(/[0-9]/)
    .withMessage("Password must contain at least one number");

const fullName = () =>
  body("fullName")
    .trim()
    .isLength({ min: 2, max: 120 })
    .withMessage("Enter your full name")
    .matches(/^[\p{L}\p{M}\s.'\-]+$/u)
    .withMessage("Name contains unsupported characters");

const phPhone = (field = "phone", optional = true) => {
  const chain = body(field);
  const applied = optional ? chain.optional({ values: "falsy" }) : chain;
  return applied
    .customSanitizer((v) => (typeof v === "string" ? v.replace(/[\s()\-]/g, "") : v))
    .matches(/^(\+?63|0)9\d{9}$/)
    .withMessage("Enter a valid PH mobile number, e.g. 09171234567");
};

const uuidParam = (name) =>
  param(name).isUUID().withMessage(`${name} must be a valid id`);

const money = (field, { min = 0, max = 1000000 } = {}) =>
  body(field)
    .isFloat({ min, max })
    .withMessage(`${field} must be a number between ${min} and ${max}`)
    .toFloat();

const isoDate = (field, optional = false) => {
  const chain = optional ? body(field).optional({ values: "falsy" }) : body(field);
  return chain.isISO8601().withMessage(`${field} must be a valid date`).toDate();
};

const shortText = (field, { min = 1, max = 500, optional = false } = {}) => {
  const chain = optional ? body(field).optional({ values: "falsy" }) : body(field);
  return chain
    .isString()
    .trim()
    .isLength({ min, max })
    .withMessage(`${field} must be between ${min} and ${max} characters`);
};

const enumField = (field, values, { optional = false } = {}) => {
  const chain = optional ? body(field).optional({ values: "falsy" }) : body(field);
  return chain.isIn(values).withMessage(`${field} must be one of: ${values.join(", ")}`);
};

const urlArray = (field, max = 10) =>
  body(field)
    .optional()
    .isArray({ max })
    .withMessage(`${field} must be an array of at most ${max} URLs`)
    .bail()
    .custom((arr) => arr.every((u) => typeof u === "string" && u.length <= 500))
    .withMessage(`${field} entries must be strings under 500 characters`);

const dateQuery = (name) =>
  query(name).optional().isISO8601().withMessage(`${name} must be an ISO date`);

module.exports = {
  validate,
  rules: {
    email,
    password,
    fullName,
    phPhone,
    uuidParam,
    money,
    isoDate,
    shortText,
    enumField,
    urlArray,
    dateQuery,
  },
};
