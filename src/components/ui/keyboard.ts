/** Some input methods signal a composition key only through the legacy 229 code. */
export function isComposing(event: KeyboardEvent) {
  return event.isComposing || event.keyCode === 229
}
