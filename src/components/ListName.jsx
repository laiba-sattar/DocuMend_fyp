/**
 * ListName — the chosen name on a closed <select>, ending in "…" when there is
 * no room for all of it. Goes before the options.
 *
 * Browsers whose lists cannot be styled skip a button in a <select> and show
 * the chosen option as always. React's development build does not know the
 * element may stand there and says so once in the console; nothing breaks.
 */
export default function ListName({ children }) {
  return <button type="button"><span className="dash-list-name">{children}</span></button>;
}
