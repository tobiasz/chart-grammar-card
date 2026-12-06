// The table view: a TableModel (adapters/tanstack/accessible.ts) as an HTML table in the card's table box, a region
// named by the table's caption. Redrawing keeps the scroll position, so a refresh does not move what is being read.

import type { TableModel } from '../adapters/tanstack/accessible.ts';

const CAPTION_ID = 'table-caption';

function cell(tag: 'th' | 'td', text: string, scope?: 'col' | 'row'): HTMLElement {
  const node = document.createElement(tag);
  if (scope) node.setAttribute('scope', scope);
  node.textContent = text;
  return node;
}

export class TableView {
  readonly #box: HTMLElement;

  /** The view draws into `box` (the card's `.table`, a focusable region). */
  constructor(box: HTMLElement) {
    this.#box = box;
    box.setAttribute('aria-labelledby', CAPTION_ID);
  }

  /** Draws the model: caption, column headers, a header and the cells per row; `empty` for a table without rows. */
  render(model: TableModel, empty: string): void {
    const box = this.#box;
    const { scrollTop, scrollLeft } = box;
    const table = document.createElement('table');
    const caption = document.createElement('caption');
    caption.setAttribute('id', CAPTION_ID);
    caption.textContent = model.caption;
    const head = document.createElement('thead');
    const headRow = document.createElement('tr');
    headRow.append(...model.columns.map((text) => cell('th', text, 'col')));
    head.append(headRow);
    const body = document.createElement('tbody');
    for (const row of model.rows) {
      const tr = document.createElement('tr');
      tr.append(cell('th', row.header, 'row'), ...row.cells.map((text) => cell('td', text)));
      body.append(tr);
    }
    if (!model.rows.length) {
      const tr = document.createElement('tr');
      const only = cell('td', empty);
      only.setAttribute('colspan', String(Math.max(1, model.columns.length)));
      tr.append(only);
      body.append(tr);
    }
    table.append(caption, head, body);
    box.replaceChildren(table);
    box.scrollTop = scrollTop;
    box.scrollLeft = scrollLeft;
  }

  /** Empties the box (the chart is back). */
  clear(): void {
    this.#box.replaceChildren();
  }
}
