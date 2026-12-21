import assert from "node:assert/strict";
import test from "node:test";
import {errorMessage} from "../lib/auth.ts";
import {InvalidFormDataError, textField} from "../lib/form-data.ts";

test("reads text form fields without changing their values", () => {
  const form = new FormData();
  form.set("email", "alex@example.com");
  form.set("empty", "");
  assert.equal(textField(form, "email"), "alex@example.com");
  assert.equal(textField(form, "empty"), "");
});

test("rejects missing and file values with a user-facing error", () => {
  const form = new FormData();
  form.set("file", new File(["content"], "example.txt"));
  for (const field of ["missing", "file"]) {
    assert.throws(() => textField(form, field), error => {
      assert.ok(error instanceof InvalidFormDataError);
      assert.equal(errorMessage(error), "Bitte überprüfe deine Angaben.");
      return true;
    });
  }
});
