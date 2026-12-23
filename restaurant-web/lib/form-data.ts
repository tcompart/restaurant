export class InvalidFormDataError extends Error {
  constructor() {
    super("Bitte überprüfe deine Angaben.");
  }
}

export function textField(form: FormData, name: string): string {
  const value = form.get(name);
  if (typeof value !== "string") {
    throw new InvalidFormDataError();
  }
  return value;
}
