/**
 * ParamTable — a request's parameters (the props' JSDoc in ../../types.ts says when to use it): a Table with each
 * parameter's name (monospace), where it goes, its type, required or optional, and what it does; a line when there
 * are none.
 */
import { t } from '../../adapters/strings.ts';
import type { ParamTableProps } from '../../types.ts';
import { Badge } from '../../Badge/Badge.tsx';
import { Table, TableBody, TableCell, TableHead, TableRow } from '../../Table/Table.tsx';
import { Text } from '../../Text/Text.tsx';
import styles from './ParamTable.module.css';

export function ParamTable({ label, params, empty }: ParamTableProps) {
  if (params.length === 0) {
    return empty === undefined ? null : (
      <Text size="sm" tone="muted">
        {empty}
      </Text>
    );
  }
  return (
    <div className={styles['param-table']} data-ui="param-table">
      <Table label={label}>
        <TableHead>
          <TableRow>
            <TableCell header>{t('ui.paramTable.name')}</TableCell>
            <TableCell header>{t('ui.paramTable.location')}</TableCell>
            <TableCell header>{t('ui.paramTable.type')}</TableCell>
            <TableCell header>{t('ui.paramTable.description')}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {params.map((param) => (
            <TableRow key={`${param.location}:${param.name}`}>
              <TableCell header>
                <span className={styles['name']}>
                  <code>{param.name}</code>
                  <Badge tone={param.required ? 'accent' : 'neutral'}>
                    {param.required ? t('ui.paramTable.required') : t('ui.paramTable.optional')}
                  </Badge>
                </span>
              </TableCell>
              <TableCell>{t(`ui.paramTable.locations.${param.location}`)}</TableCell>
              <TableCell>
                <code className={styles['type']}>{param.type}</code>
              </TableCell>
              <TableCell>{param.description ?? ''}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
