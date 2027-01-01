import { ROLES } from "./roles";

export function roleHomePath(role) {
  switch (role) {
    case "SUPER_ADMIN":
      return "/super-admin";
    case "ADMIN":
      return "/admin";
    case "OPERATOR":
      return "/operator";
    case "CASHIER":
      return "/cashier";
    case "STOCK_CLERK":
      return "/stock";
    case "PLUMBER":
      return "/plumber";
    default:
      return "/customer";
  }
}

// Alias kept so both names resolve to the same logic — several pages were
// already importing one or the other.
export const routeForRole = roleHomePath;

export function roleLabel(role) {
  return ROLES[role]?.title || "Customer";
}
