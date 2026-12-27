/**
 * SchemaView — a JSON shape as a nested list (the props' JSDoc in ../../types.ts says when to use it): the root's type
 * and description, then each field (name, type, "required", allowed values, description) with its own fields nested
 * below it, an array's element under "Each item:", down to `maxDepth` levels.
 */
import { t } from '../../adapters/strings.ts';
import type { SchemaNode, SchemaViewProps } from '../../types.ts';
import { Badge } from '../../Badge/Badge.tsx';
import styles from './SchemaView.module.css';

function TypeLine({ node }: { readonly node: SchemaNode }) {
  return (
    <>
      <code className={styles['type']}>{node.type}</code>
      {node.enumValues === undefined || node.enumValues.length === 0 ? null : (
        <span className={styles['values']}>{t('ui.schemaView.oneOf', { values: node.enumValues.join(', ') })}</span>
      )}
    </>
  );
}

function Fields({
  node,
  depth,
  maxDepth,
}: {
  readonly node: SchemaNode;
  readonly depth: number;
  readonly maxDepth: number;
}) {
  const element = node.items;
  if (node.properties === undefined && element === undefined) return null;
  if (depth >= maxDepth) return <p className={styles['more']}>{t('ui.schemaView.deeper')}</p>;
  if (node.properties === undefined && element !== undefined) {
    return (
      <div className={styles['items']}>
        <span className={styles['each']}>{t('ui.schemaView.each')}</span>
        <TypeLine node={element} />
        {element.description === undefined ? null : <p className={styles['description']}>{element.description}</p>}
        <Fields node={element} depth={depth + 1} maxDepth={maxDepth} />
      </div>
    );
  }
  return (
    <ul className={styles['fields']}>
      {(node.properties ?? []).map((property) => (
        <li key={property.name} className={styles['field']}>
          <span className={styles['head']}>
            <code className={styles['name']}>{property.name}</code>
            <TypeLine node={property.node} />
            {property.required ? <Badge tone="accent">{t('ui.schemaView.required')}</Badge> : null}
          </span>
          {property.node.description === undefined ? null : (
            <p className={styles['description']}>{property.node.description}</p>
          )}
          <Fields node={property.node} depth={depth + 1} maxDepth={maxDepth} />
        </li>
      ))}
    </ul>
  );
}

export function SchemaView({ label, schema, maxDepth = 4 }: SchemaViewProps) {
  return (
    <section className={styles['schema-view']} data-ui="schema-view" aria-label={label}>
      <span className={styles['head']}>
        <TypeLine node={schema} />
      </span>
      {schema.description === undefined ? null : <p className={styles['description']}>{schema.description}</p>}
      <Fields node={schema} depth={0} maxDepth={maxDepth} />
    </section>
  );
}
