import { defineHandler } from "void";
import { getUser } from "void/auth";

// The auth server has no home page of its own: send people to their account or to login.
export const loader = defineHandler((c) => c.redirect(getUser() === null ? "/login" : "/account"));
