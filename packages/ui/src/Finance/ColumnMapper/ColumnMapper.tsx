/**
 * ColumnMapper — which column of a file holds which field: a Select per field ("Not in this file" first, then the
 * file's headers), then a preview Table of the first rows read through the mapping (only mapped fields).
 */
import { t } from '../../adapters/strings.ts';
import type { ColumnMapperProps, SelectOption } from '../../types.ts';
import { Select } from '../../Select/Select.tsx';
import { Table, TableBody, TableCell, TableHead, TableRow } from '../../Table/Table.tsx';
import styles from './ColumnMapper.module.css';

const NONE = 'none';

export function ColumnMapper({
  label,
  columns,
  fields,
  mapping,
  onChange,
  previewRows,
  previewLabel,
  formatPreview = (_fieldId, cell) => cell,
}: ColumnMapperProps) {
  const options: SelectOption<string>[] = [
    { value: NONE, label: t('ui.finance.mapper.none') },
    ...columns.map((header, index) => ({
      value: String(index),
      label:
        header.trim() === ''
          ? t('ui.finance.mapper.column', { number: String(index + 1) })
          : t('ui.finance.mapper.columnNamed', { number: String(index + 1), name: header }),
    })),
  ];
  const mapped = fields.filter((field) => (mapping[field.id] ?? null) !== null);
  return (
    <div className={styles['column-mapper']} data-ui="column-mapper" role="group" aria-label={label}>
      <div className={styles['fields']}>
        {fields.map((field) => {
          const index = mapping[field.id] ?? null;
          return (
            <span key={field.id} className={styles['field']}>
              <Select
                label={field.label}
                value={index === null ? NONE : String(index)}
                options={options}
                {...(field.description === undefined ? {} : { description: field.description })}
                {...(field.error === undefined ? {} : { error: field.error })}
                {...(field.required === true ? { required: true } : {})}
                onChange={(value) => {
                  onChange({ ...mapping, [field.id]: value === NONE ? null : Number(value) });
                }}
              />
            </span>
          );
        })}
      </div>
      {mapped.length === 0 || previewRows.length === 0 ? null : (
        <Table label={previewLabel}>
          <TableHead>
            <TableRow>
              {mapped.map((field) => (
                <TableCell key={field.id} header>
                  {field.label}
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {previewRows.map((row, rowIndex) => (
              // Preview rows have no identity of their own: their position is it.
              <TableRow key={rowIndex}>
                {mapped.map((field) => {
                  const index = mapping[field.id] ?? null;
                  const cell = index === null ? '' : (row[index] ?? '');
                  return <TableCell key={field.id}>{formatPreview(field.id, cell)}</TableCell>;
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
