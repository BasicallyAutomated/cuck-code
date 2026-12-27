/**
 * Inputs and pickers: radio groups, sliders, number fields, comboboxes (static, async, multiple), chips, tag input,
 * password and one-time-code fields, the file dropzone, the calendar and the date/time pickers, and the form
 * pattern (Form + ErrorSummary). Dates are pinned to a fixed "today" so the screenshots never drift.
 */
import { useEffect, useState } from 'react';
import type { ApiScope } from '../../../api/contract/index.ts';
import { scopeOptionGroups } from '../../../app/platform/vocabulary.ts';
import { t } from '../../../copy/index.ts';
import {
  Button,
  Calendar,
  CheckboxGroup,
  Chip,
  Combobox,
  ConfigFields,
  DatePicker,
  DateRangePicker,
  ErrorSummary,
  FileDropzone,
  Form,
  Grid,
  Inline,
  NumberField,
  OtpField,
  PasswordField,
  RadioGroup,
  Slider,
  Stack,
  TagInput,
  TextField,
  TimeField,
  useToast,
  type ComboboxOption,
  type DateRange,
  type FormFieldError,
  type IsoDate,
  type ConfigFieldValue,
} from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';

type Plan = 'free' | 'team' | 'enterprise';
type Size = 'small' | 'medium' | 'large';

const TODAY: IsoDate = '2026-10-14';
const SEARCH_DELAY_MS = 400;
const MAX_UPLOAD_BYTES = 5_000_000;

const isWeekend = (date: IsoDate): boolean => {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
};

function timezones(): readonly ComboboxOption[] {
  return [
    { value: 'utc', label: t('gallery.inputs.timezone.options.utc') },
    { value: 'london', label: t('gallery.inputs.timezone.options.london') },
    { value: 'berlin', label: t('gallery.inputs.timezone.options.berlin') },
    { value: 'new-york', label: t('gallery.inputs.timezone.options.newYork') },
    { value: 'chicago', label: t('gallery.inputs.timezone.options.chicago') },
    { value: 'los-angeles', label: t('gallery.inputs.timezone.options.losAngeles') },
    { value: 'tokyo', label: t('gallery.inputs.timezone.options.tokyo') },
    { value: 'sydney', label: t('gallery.inputs.timezone.options.sydney') },
  ];
}

function people(): readonly ComboboxOption[] {
  return [
    {
      value: 'rivera',
      label: t('gallery.inputs.reviewer.people.rivera'),
      detail: t('gallery.inputs.reviewer.roles.design'),
    },
    {
      value: 'riley',
      label: t('gallery.inputs.reviewer.people.riley'),
      detail: t('gallery.inputs.reviewer.roles.engineering'),
    },
    {
      value: 'morgan',
      label: t('gallery.inputs.reviewer.people.morgan'),
      detail: t('gallery.inputs.reviewer.roles.research'),
    },
    { value: 'sam', label: t('gallery.inputs.reviewer.people.sam'), detail: t('gallery.inputs.reviewer.roles.design') },
  ];
}

function languages(): readonly ComboboxOption[] {
  return [
    { value: 'en', label: t('gallery.inputs.languages.english') },
    { value: 'de', label: t('gallery.inputs.languages.german') },
    { value: 'ja', label: t('gallery.inputs.languages.japanese') },
    { value: 'es', label: t('gallery.inputs.languages.spanish') },
    { value: 'fr', label: t('gallery.inputs.languages.french') },
    { value: 'pt', label: t('gallery.inputs.languages.portuguese') },
  ];
}

/** A stand-in for a directory search: results arrive after a short delay; "zz" finds nobody. */
function usePeopleSearch(query: string): { readonly results: readonly ComboboxOption[]; readonly loading: boolean } {
  const [results, setResults] = useState<readonly ComboboxOption[]>([]);
  const [settled, setSettled] = useState('');
  useEffect(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (needle === '') return undefined;
    const timer = setTimeout(() => {
      setResults(people().filter((person) => person.label.toLocaleLowerCase().includes(needle)));
      setSettled(query);
    }, SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [query]);
  if (query.trim() === '') return { results: [], loading: false };
  return { results, loading: settled !== query };
}

function RadioSpecimens() {
  const [plan, setPlan] = useState<Plan | null>('team');
  const [size, setSize] = useState<Size | null>(null);
  return (
    <>
      <Specimen caption={t('gallery.inputs.captions.radioGroup')}>
        <RadioGroup<Plan>
          label={t('gallery.inputs.plan.label')}
          value={plan}
          onChange={setPlan}
          options={[
            { value: 'free', label: t('gallery.inputs.plan.free'), description: t('gallery.inputs.plan.freeHelp') },
            { value: 'team', label: t('gallery.inputs.plan.team'), description: t('gallery.inputs.plan.teamHelp') },
            {
              value: 'enterprise',
              label: t('gallery.inputs.plan.enterprise'),
              description: t('gallery.inputs.plan.enterpriseHelp'),
              disabled: true,
            },
          ]}
        />
      </Specimen>
      <Specimen caption={t('gallery.inputs.captions.radioRow')}>
        <RadioGroup<Size>
          label={t('gallery.inputs.size.label')}
          orientation="horizontal"
          {...(size === null ? { error: t('gallery.inputs.size.error') } : {})}
          required
          value={size}
          onChange={setSize}
          options={[
            { value: 'small', label: t('gallery.inputs.size.small') },
            { value: 'medium', label: t('gallery.inputs.size.medium') },
            { value: 'large', label: t('gallery.inputs.size.large') },
          ]}
        />
      </Specimen>
    </>
  );
}

function NumberSpecimens() {
  const [volume, setVolume] = useState(0.4);
  const [price, setPrice] = useState<readonly [number, number]>([80, 240]);
  const [seats, setSeats] = useState<number | null>(5);
  const [budget, setBudget] = useState<number | null>(1250);
  return (
    <>
      <Specimen caption={t('gallery.inputs.captions.slider')}>
        <Stack gap="4">
          <Slider
            label={t('gallery.inputs.volume')}
            value={volume}
            onChange={setVolume}
            max={1}
            step={0.05}
            format={{ kind: 'percent' }}
          />
          <Slider label={t('gallery.inputs.brightness')} value={70} onChange={setVolume} disabled />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.inputs.captions.sliderRange')}>
        <Slider
          label={t('gallery.inputs.price')}
          description={t('gallery.inputs.priceHelp')}
          value={price}
          onChange={setPrice}
          min={0}
          max={500}
          step={10}
          format={{ kind: 'currency', currency: 'USD' }}
        />
      </Specimen>
      <Specimen caption={t('gallery.inputs.captions.numberField')}>
        <Stack gap="4">
          <NumberField
            label={t('gallery.inputs.seats')}
            description={t('gallery.inputs.seatsHelp')}
            value={seats}
            onChange={setSeats}
            min={1}
            max={50}
          />
          <NumberField
            label={t('gallery.inputs.budget')}
            value={budget}
            onChange={setBudget}
            min={0}
            step={50}
            format={{ kind: 'currency', currency: 'USD' }}
          />
        </Stack>
      </Specimen>
    </>
  );
}

function ComboboxSpecimens() {
  const [zone, setZone] = useState<string | null>('berlin');
  const [reviewer, setReviewer] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [spoken, setSpoken] = useState<readonly string[]>(['en', 'ja']);
  const search = usePeopleSearch(query);
  return (
    <>
      <Specimen caption={t('gallery.inputs.captions.comboboxStatic')}>
        <Combobox
          label={t('gallery.inputs.timezone.label')}
          placeholder={t('gallery.inputs.timezone.placeholder')}
          options={timezones()}
          value={zone}
          onChange={setZone}
        />
      </Specimen>
      <Specimen caption={t('gallery.inputs.captions.comboboxAsync')}>
        <Combobox
          label={t('gallery.inputs.reviewer.label')}
          description={t('gallery.inputs.reviewer.description')}
          placeholder={t('gallery.inputs.reviewer.placeholder')}
          emptyLabel={t('gallery.inputs.reviewer.empty')}
          options={search.results}
          loading={search.loading}
          onQueryChange={setQuery}
          value={reviewer}
          onChange={setReviewer}
        />
      </Specimen>
      <Specimen caption={t('gallery.inputs.captions.comboboxMultiple')}>
        <Combobox
          multiple
          label={t('gallery.inputs.languages.label')}
          options={languages()}
          value={spoken}
          onChange={setSpoken}
        />
      </Specimen>
    </>
  );
}

function TextSpecimens() {
  const [removed, setRemoved] = useState(false);
  const [tags, setTags] = useState<readonly string[]>([
    t('gallery.inputs.tags.first'),
    t('gallery.inputs.tags.second'),
  ]);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [files, setFiles] = useState<readonly File[]>([]);
  return (
    <>
      <Specimen caption={t('gallery.inputs.captions.chip')}>
        <Inline gap="2" wrap>
          <Chip label={t('gallery.inputs.chips.plain')} />
          <Chip label={t('gallery.inputs.chips.withIcon')} icon="document" />
          {removed ? null : (
            <Chip
              label={t('gallery.inputs.chips.removable')}
              onRemove={() => {
                setRemoved(true);
              }}
            />
          )}
        </Inline>
      </Specimen>
      <Specimen caption={t('gallery.inputs.captions.tagInput')}>
        <TagInput
          label={t('gallery.inputs.tags.label')}
          description={t('gallery.inputs.tags.description')}
          placeholder={t('gallery.inputs.tags.placeholder')}
          value={tags}
          onChange={setTags}
          max={5}
        />
      </Specimen>
      <Specimen caption={t('gallery.inputs.captions.passwordField')}>
        <PasswordField
          label={t('gallery.inputs.password.label')}
          description={t('gallery.inputs.password.description')}
          autoComplete="new-password"
          value={password}
          onChange={setPassword}
        />
      </Specimen>
      <Specimen caption={t('gallery.inputs.captions.otpField')}>
        <OtpField
          label={t('gallery.inputs.otp.label')}
          description={t('gallery.inputs.otp.description')}
          value={code}
          onChange={setCode}
        />
      </Specimen>
      <Specimen caption={t('gallery.inputs.captions.fileDropzone')}>
        <Stack gap="2">
          <FileDropzone
            label={t('gallery.inputs.files.label')}
            description={t('gallery.inputs.files.description')}
            accept={['image/*', '.pdf']}
            maxSize={MAX_UPLOAD_BYTES}
            onFiles={setFiles}
          />
          {files.length > 0 ? (
            <Inline gap="2" wrap>
              {files.map((file) => (
                <Chip key={file.name} label={file.name} icon="document" />
              ))}
            </Inline>
          ) : null}
        </Stack>
      </Specimen>
    </>
  );
}

function DateSpecimens() {
  const [departure, setDeparture] = useState<IsoDate | null>('2026-10-21');
  const [stay, setStay] = useState<DateRange>({ start: '2026-10-19', end: '2026-10-23' });
  const [start, setStart] = useState<IsoDate | null>('2026-10-14');
  const [due, setDue] = useState<IsoDate | null>(null);
  const [reminder, setReminder] = useState<string | null>('14:30');
  const [period, setPeriod] = useState<DateRange>({ start: '2026-10-01', end: '2026-10-31' });
  return (
    <>
      <Specimen caption={t('gallery.inputs.captions.calendar')}>
        <Calendar
          label={t('gallery.inputs.calendar')}
          today={TODAY}
          min={TODAY}
          isDateDisabled={isWeekend}
          value={departure}
          onChange={setDeparture}
        />
      </Specimen>
      <Specimen caption={t('gallery.inputs.captions.calendarRange')}>
        <Calendar mode="range" label={t('gallery.inputs.stay')} today={TODAY} value={stay} onChange={setStay} />
      </Specimen>
      <Specimen caption={t('gallery.inputs.captions.datePicker')}>
        <Stack gap="4">
          <DatePicker
            label={t('gallery.inputs.datePicker.label')}
            description={t('gallery.inputs.datePicker.description')}
            today={TODAY}
            value={start}
            onChange={setStart}
          />
          <DatePicker
            label={t('gallery.inputs.datePicker.errorLabel')}
            error={t('gallery.inputs.datePicker.error')}
            today={TODAY}
            min={TODAY}
            value={due}
            onChange={setDue}
          />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.inputs.captions.timeField')}>
        <TimeField label={t('gallery.inputs.time.label')} value={reminder} onChange={setReminder} />
      </Specimen>
      <Specimen caption={t('gallery.inputs.captions.dateRangePicker')}>
        <DateRangePicker label={t('gallery.inputs.range.label')} today={TODAY} value={period} onChange={setPeriod} />
      </Specimen>
    </>
  );
}

function FormSpecimens() {
  const toast = useToast();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [plan, setPlan] = useState<Plan | null>(null);
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  // A field's `error`, when the last submit found one (spread: the prop is absent, not undefined, otherwise).
  const errorFor = (fieldId: string) => {
    const message = errors.find((error) => error.fieldId === fieldId)?.message;
    return message === undefined ? {} : { error: message };
  };
  return (
    <>
      <Specimen caption={t('gallery.inputs.captions.errorSummary')}>
        <ErrorSummary
          headingLevel={3}
          errors={[
            { fieldId: 'gallery-form-name', message: t('gallery.inputs.form.nameError') },
            { fieldId: 'gallery-form-email', message: t('gallery.inputs.form.emailError') },
          ]}
        />
      </Specimen>
      <Specimen caption={t('gallery.inputs.captions.form')}>
        <Form
          label={t('gallery.inputs.captions.form')}
          errors={errors}
          onSubmit={() => {
            const next: FormFieldError[] = [];
            if (name.trim() === '')
              next.push({ fieldId: 'gallery-form-name', message: t('gallery.inputs.form.nameError') });
            if (!email.includes('@')) {
              next.push({ fieldId: 'gallery-form-email', message: t('gallery.inputs.form.emailError') });
            }
            if (plan === null) next.push({ fieldId: 'gallery-form-plan', message: t('gallery.inputs.form.planError') });
            setErrors(next);
            if (next.length === 0) toast.show({ title: t('gallery.inputs.form.saved'), tone: 'success' });
          }}
        >
          <TextField
            id="gallery-form-name"
            label={t('gallery.inputs.form.name')}
            {...errorFor('gallery-form-name')}
            value={name}
            onChange={setName}
          />
          <TextField
            id="gallery-form-email"
            type="email"
            label={t('gallery.inputs.form.email')}
            {...errorFor('gallery-form-email')}
            value={email}
            onChange={setEmail}
          />
          <RadioGroup<Plan>
            id="gallery-form-plan"
            label={t('gallery.inputs.form.plan')}
            orientation="horizontal"
            {...errorFor('gallery-form-plan')}
            value={plan}
            onChange={setPlan}
            options={[
              { value: 'free', label: t('gallery.inputs.plan.free') },
              { value: 'team', label: t('gallery.inputs.plan.team') },
            ]}
          />
          <Inline>
            <Button type="submit" variant="secondary">
              {t('gallery.inputs.form.submit')}
            </Button>
          </Inline>
        </Form>
      </Specimen>
    </>
  );
}

/** ConfigFields' field id prefix. */
const CONFIG_PREFIX = 'gallery-config';

/** CheckboxGroup over the API's scopes (the platform vocabulary), two columns, Select all per group, an error until one is on. */
function CheckboxGroupSpecimen() {
  const [scopes, setScopes] = useState<readonly ApiScope[]>([]);
  return (
    <CheckboxGroup<ApiScope>
      label={t('gallery.inputs.checkboxGroup.label')}
      description={t('gallery.inputs.checkboxGroup.description')}
      groups={scopeOptionGroups().slice(0, 3)}
      value={scopes}
      onChange={setScopes}
      groupToggle
      columns={2}
      required
      {...(scopes.length === 0 ? { error: t('gallery.inputs.checkboxGroup.error') } : {})}
    />
  );
}

/** ConfigFields from a spec: a required text field (with its error while empty), a select and a switch. */
function ConfigFieldsSpecimen() {
  const [values, setValues] = useState<Readonly<Record<string, ConfigFieldValue>>>({
    priority: 'normal',
    notify: true,
  });
  const project = values['project'];
  return (
    <ConfigFields
      idPrefix={CONFIG_PREFIX}
      fields={[
        {
          kind: 'text',
          id: 'project',
          label: t('gallery.inputs.configFields.project'),
          description: t('gallery.inputs.configFields.projectHint'),
          required: true,
        },
        {
          kind: 'select',
          id: 'priority',
          label: t('gallery.inputs.configFields.priority'),
          required: true,
          options: [
            { value: 'low', label: t('gallery.inputs.configFields.low') },
            { value: 'normal', label: t('gallery.inputs.configFields.normal') },
            { value: 'high', label: t('gallery.inputs.configFields.high') },
          ],
        },
        { kind: 'switch', id: 'notify', label: t('gallery.inputs.configFields.notify') },
      ]}
      values={values}
      errors={
        typeof project === 'string' && project.trim() !== ''
          ? {}
          : { project: t('gallery.inputs.configFields.required') }
      }
      onChange={(id, value) => {
        setValues((current) => ({ ...current, [id]: value }));
      }}
    />
  );
}

export function InputsSection() {
  return (
    <GallerySection name="inputs" title={t('gallery.inputs.title')}>
      <Grid gap="6" minColumn="md">
        <RadioSpecimens />
        <NumberSpecimens />
        <ComboboxSpecimens />
        <TextSpecimens />
        <DateSpecimens />
        <FormSpecimens />
        <Specimen caption={t('gallery.inputs.checkboxGroup.caption')}>
          <CheckboxGroupSpecimen />
        </Specimen>
        <Specimen caption={t('gallery.inputs.configFields.caption')}>
          <ConfigFieldsSpecimen />
        </Specimen>
        {/* @gen:specimens:inputs */}
      </Grid>
    </GallerySection>
  );
}
