import * as React from "react";
import s from "./ObservationReport.module.css";
import {
  DATA_COLLECTION_OPTIONS,
  ETHICS_OPTIONS,
  REPORT_CONTACT_EMAIL,
  REPORT_WEBSITE,
  longDate,
  time12,
} from "./reportOptions";

/**
 * The Observation Supervision Report laid out like the client's two-page
 * template, as two sheets: page 1 is the header and sections 1-6, page 2 is
 * sections 7-9 and the signature.
 *
 * Editable when `onChange(field, value)` is given (the form); otherwise it
 * shows a submitted report. `errors` is { field: message } from validation.
 */
export default function ReportDocument({ values, onChange, errors = {} }) {
  const editable = Boolean(onChange);
  const ctx = { values, onChange, errors, editable };

  return (
    <div className={s.sheets}>
      <Sheet page={1}>
        <h2 className={s.title}>OBSERVATION SUPERVISION REPORT</h2>
        <p className={s.subtitle}>Fieldwork / Clinical Supervision Observation Form</p>

        <Bar n={1}>Credentials of the Supervisee</Bar>
        <Table
          columns={[
            { label: "Full Name", field: "superviseeName", required: true, autoComplete: "name" },
            { label: "Credential", field: "credential", placeholder: "e.g. RBT, BCaBA" },
            { label: "Number of Registry", field: "registryNumber" },
          ]}
          ctx={ctx}
        />

        <Bar n={2} navy>
          Observation Details
        </Bar>
        <Table
          columns={[
            { label: "Date of Observation", field: "observationDate", type: "date", required: true },
            { label: "Time Span of Observation (Start – End)", custom: <TimeSpan ctx={ctx} /> },
          ]}
          ctx={ctx}
        />

        <Bar n={3}>Data</Bar>
        <Checks field="dataCollection" options={DATA_COLLECTION_OPTIONS} legend="Data collection" ctx={ctx} exclusive="not_observed" />

        <Bar n={4}>Prompting</Bar>
        <Comments field="promptingComments" ctx={ctx} label="Prompting comments" />
        <Bar n={5}>Reinforcing</Bar>
        <Comments field="reinforcingComments" ctx={ctx} label="Reinforcing comments" />
        <Bar n={6}>Implementation of Programs</Bar>
        <Comments field="programImplementationComments" ctx={ctx} label="Implementation of programs comments" />
      </Sheet>

      <Sheet page={2}>
        <Bar n={7} first>
          Ethics and Client-Centered Practice
        </Bar>
        <Checks field="ethics" options={ETHICS_OPTIONS} legend="Ethics and client-centered practice" ctx={ctx} />
        <Comments field="ethicsComments" ctx={ctx} label="Ethics comments" />

        <Bar n={8}>Behavior Management &amp; Skill Acquisition</Bar>
        <Comments field="behaviorManagementComments" ctx={ctx} label="Behavior management and skill acquisition comments" />

        <Bar n={9}>Additional Comments</Bar>
        <Comments field="additionalComments" ctx={ctx} rows={6} label="Additional comments" noLabel />

        <div style={{ marginTop: 28 }}>
          <Table
            signature
            columns={[
              { label: "Supervisor Signature", field: "supervisorSignature", required: true, signature: true, placeholder: "Type your full name" },
              { label: "Date", field: "signatureDate", type: "date", required: true },
            ]}
            ctx={ctx}
          />
        </div>
      </Sheet>
    </div>
  );
}

function Sheet({ page, children }) {
  return (
    <section className={s.sheet} aria-label={`Page ${page} of 2`}>
      <div className={s.contact}>
        <span>
          <b>Contact:</b> {REPORT_CONTACT_EMAIL}
        </span>
        <span>
          <b>Website:</b> {REPORT_WEBSITE}
        </span>
      </div>
      <div className={s.sheetBody}>{children}</div>
      <div className={s.footer}>
        <span>Confidential — For Supervision Purposes Only</span>
        <span>
          Page {page} of 2
        </span>
      </div>
    </section>
  );
}

function Bar({ n, navy, first, children }) {
  return (
    <h3 className={`${s.bar} ${navy ? s.barNavy : ""}`} style={first ? { marginTop: 0 } : undefined}>
      {n}. {children}
    </h3>
  );
}

const fieldId = (field) => `osr-${field}`;

function ErrorText({ field, errors }) {
  return errors[field] ? (
    <div className={s.error} id={`${fieldId(field)}-error`} role="alert">
      {errors[field]}
    </div>
  ) : null;
}

function Table({ columns, ctx, signature }) {
  const { values, onChange, errors, editable } = ctx;
  return (
    <div className={s.table} style={{ "--cols": columns.length }}>
      {columns.map((c) => {
        const invalid = c.field && errors[c.field];
        const shown =
          c.type === "date" ? longDate(values[c.field] ? `${values[c.field]}T00:00:00Z` : null) : values[c.field];
        return (
          <div key={c.label} className={s.cell}>
            <label
              className={`${s.cellLabel} ${signature ? s.signatureLabel : ""}`}
              htmlFor={c.field && editable ? fieldId(c.field) : undefined}
            >
              {c.label}
              {editable && c.required ? <span aria-hidden="true"> *</span> : null}
            </label>
            <div className={`${s.cellValue} ${c.signature ? s.signatureValue : ""} ${invalid ? s.invalid : ""}`}>
              {c.custom ||
                (editable ? (
                  <input
                    id={fieldId(c.field)}
                    className={s.input}
                    type={c.type || "text"}
                    value={values[c.field] || ""}
                    onChange={(e) => onChange(c.field, e.target.value)}
                    placeholder={c.placeholder}
                    autoComplete={c.autoComplete || "off"}
                    maxLength={c.type ? undefined : 120}
                    required={c.required}
                    aria-required={c.required || undefined}
                    aria-invalid={invalid ? "true" : undefined}
                    aria-describedby={invalid ? `${fieldId(c.field)}-error` : undefined}
                  />
                ) : (
                  shown || " "
                ))}
              {c.field && <ErrorText field={c.field} errors={errors} />}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function TimeSpan({ ctx }) {
  const { values, onChange, errors, editable } = ctx;
  if (!editable) {
    return values.startTime && values.endTime ? `${time12(values.startTime)} – ${time12(values.endTime)}` : " ";
  }
  const input = (field, label) => (
    <input
      id={fieldId(field)}
      className={s.input}
      type="time"
      value={values[field] || ""}
      onChange={(e) => onChange(field, e.target.value)}
      aria-label={`${label} time`}
      required
      aria-required
      aria-invalid={errors[field] ? "true" : undefined}
      aria-describedby={errors[field] ? `${fieldId(field)}-error` : undefined}
    />
  );
  return (
    <>
      <div className={s.timeRow}>
        {input("startTime", "Start")}
        <span aria-hidden="true">–</span>
        {input("endTime", "End")}
      </div>
      <ErrorText field="startTime" errors={errors} />
      <ErrorText field="endTime" errors={errors} />
    </>
  );
}

/**
 * Checkboxes. `exclusive` names an option that can't be combined with the
 * others (Section 3's "was not observed to collect data"): picking it clears
 * the rest, and picking another clears it.
 */
function Checks({ field, options, legend, ctx, exclusive }) {
  const { values, onChange, errors, editable } = ctx;
  const chosen = new Set(values[field] || []);
  const toggle = (key) => {
    let next = new Set(chosen);
    if (next.has(key)) next.delete(key);
    else if (exclusive && key === exclusive) next = new Set([key]);
    else {
      next.add(key);
      if (exclusive) next.delete(exclusive);
    }
    onChange(field, options.map(([k]) => k).filter((k) => next.has(k)));
  };
  return (
    <fieldset className={s.checks}>
      <legend className="sr-only">{legend}</legend>
      {options.map(([key, label]) =>
        editable ? (
          <label key={key} className={`${s.check} ${chosen.has(key) ? s.checked : ""}`}>
            <input type="checkbox" checked={chosen.has(key)} onChange={() => toggle(key)} />
            <span>{label}</span>
          </label>
        ) : (
          <div key={key} className={`${s.check} ${s.checkStatic} ${chosen.has(key) ? s.checked : ""}`}>
            <span className={s.box} aria-hidden="true">
              {chosen.has(key) ? "✓" : ""}
            </span>
            <span>
              {label}
              <span className="sr-only">{chosen.has(key) ? " (selected)" : " (not selected)"}</span>
            </span>
          </div>
        ),
      )}
      <ErrorText field={field} errors={errors} />
    </fieldset>
  );
}

function Comments({ field, ctx, rows = 3, label, noLabel }) {
  const { values, onChange, errors, editable } = ctx;
  const max = field === "additionalComments" ? 10000 : 5000;
  return (
    <>
      {!noLabel && <div className={s.commentsLabel}>Comments:</div>}
      <div className={`${s.comment} ${errors[field] ? s.invalid : ""}`} style={{ "--rows": rows }}>
        {editable ? (
          <textarea
            id={fieldId(field)}
            className={s.textarea}
            value={values[field] || ""}
            onChange={(e) => onChange(field, e.target.value)}
            rows={rows}
            maxLength={max}
            aria-label={label}
          />
        ) : (
          <div className={s.commentText}>{values[field] || " "}</div>
        )}
      </div>
      <ErrorText field={field} errors={errors} />
    </>
  );
}
