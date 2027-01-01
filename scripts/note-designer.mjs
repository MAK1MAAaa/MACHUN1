export function noteDesignerName(value) {
  const name = value?.trim();
  return name && !/^[?？—-]+$/.test(name) ? name : undefined;
}
