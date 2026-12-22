// The handful of DOM matchers the component tests use, so the repo does not need
// @testing-library/jest-dom. Import this file for its side effect.
import { expect } from "vitest";

interface DomMatchers<R = unknown> {
  toBeInTheDocument(): R;
  toHaveAttribute(name: string, value?: unknown): R;
  toBeDisabled(): R;
  toBeEnabled(): R;
  toBeChecked(): R;
  toHaveValue(value: string): R;
  toHaveTextContent(text: string | RegExp): R;
}

declare module "vitest" {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any, no-unused-vars
  interface Assertion<T = any> extends DomMatchers<T> {}
  // eslint-disable-next-line no-unused-vars
  interface AsymmetricMatchersContaining extends DomMatchers {}
}

const el = (received: unknown) => received as HTMLElement & HTMLInputElement;

expect.extend({
  toBeInTheDocument(received) {
    const pass = !!received && !!el(received).ownerDocument?.contains(el(received));
    return { pass, message: () => `expected element ${pass ? "not " : ""}to be in the document` };
  },
  toHaveAttribute(received, name: string, value?: unknown) {
    const actual = el(received).getAttribute(name);
    const pass = value === undefined ? actual !== null : this.equals(actual, value);
    return {
      pass,
      message: () =>
        `expected ${name}="${actual}" ${pass ? "not " : ""}to match ${value === undefined ? "any value" : String(value)}`,
    };
  },
  toBeDisabled(received) {
    const pass = el(received).disabled === true;
    return { pass, message: () => `expected element ${pass ? "not " : ""}to be disabled` };
  },
  toBeEnabled(received) {
    const pass = el(received).disabled === false;
    return { pass, message: () => `expected element ${pass ? "not " : ""}to be enabled` };
  },
  toBeChecked(received) {
    const pass = el(received).checked === true;
    return { pass, message: () => `expected element ${pass ? "not " : ""}to be checked` };
  },
  toHaveValue(received, value: string) {
    const pass = el(received).value === value;
    return { pass, message: () => `expected value "${el(received).value}" ${pass ? "not " : ""}to be "${value}"` };
  },
  toHaveTextContent(received, text: string | RegExp) {
    const actual = el(received).textContent ?? "";
    const pass = typeof text === "string" ? actual.includes(text) : text.test(actual);
    return { pass, message: () => `expected "${actual}" ${pass ? "not " : ""}to contain ${String(text)}` };
  },
});
