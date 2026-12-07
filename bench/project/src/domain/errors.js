/** Something the caller got wrong. `code` is one of: not_found, conflict, invalid. */
export class DomainError extends Error {
  constructor(code, detail) {
    super(detail)
    this.code = code
  }
}
