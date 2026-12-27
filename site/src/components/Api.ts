/** The API reference's parts: an HTTP method badge, a property table and one operation. */
import { html, type SafeHtml } from '../html.ts';

export function MethodBadge({ method }: { readonly method: string }): SafeHtml {
  return html`<span class="c-method c-method--${method.toLowerCase()}">${method}</span>`;
}

export interface PropertyRow {
  readonly name: string;
  readonly type: string;
  readonly required: string;
}

export interface PropertyTableProps {
  readonly caption: string;
  readonly headers: { readonly name: string; readonly type: string; readonly required: string };
  readonly rows: readonly PropertyRow[];
  readonly scrollLabel: string;
}

export function PropertyTable({ caption, headers, rows, scrollLabel }: PropertyTableProps): SafeHtml {
  return html`<div class="c-table-scroll" tabindex="0" role="region" aria-label="${scrollLabel}">
    <table class="c-table">
      <caption>
        ${caption}
      </caption>
      <thead>
        <tr>
          <th scope="col">${headers.name}</th>
          <th scope="col">${headers.type}</th>
          <th scope="col">${headers.required}</th>
        </tr>
      </thead>
      <tbody>
        ${rows.map(
          (row) =>
            html`<tr>
              <td><code>${row.name}</code></td>
              <td><code>${row.type}</code></td>
              <td>${row.required}</td>
            </tr>`,
        )}
      </tbody>
    </table>
  </div>`;
}

export interface ApiOperationProps {
  readonly id: string;
  readonly method: string;
  readonly path: string;
  readonly note: string | null;
  readonly sections: readonly SafeHtml[];
}

export function ApiOperation({ id, method, path, note, sections }: ApiOperationProps): SafeHtml {
  return html`<section class="c-operation" aria-labelledby="${id}">
    <h2 class="c-operation__title" id="${id}">${MethodBadge({ method })} <code>${path}</code></h2>
    <p class="c-operation__id"><code>${id.replace(/^op-/, '')}</code>${note === null ? '' : html` · ${note}`}</p>
    ${sections}
  </section>`;
}
