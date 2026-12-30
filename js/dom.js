export function requireElement(scope, id) {
  const element = scope.getElementById(id);
  if (!element) throw new Error(`the page is missing #${id}, cannot initialise`);
  return element;
}
