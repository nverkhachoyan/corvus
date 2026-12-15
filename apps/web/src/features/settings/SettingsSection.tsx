import type { ReactNode } from 'react'

export function SettingsSection({
  id,
  title,
  description,
  after,
  children,
}: {
  id: string
  title: string
  description?: ReactNode
  /** Notes and errors shown under the card. */
  after?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="settings-section" aria-labelledby={id}>
      <div className="settings-section-head">
        <h2 id={id} className="settings-section-title">
          {title}
        </h2>
        {description && <p className="settings-note">{description}</p>}
      </div>
      <div className="settings-card">{children}</div>
      {after}
    </section>
  )
}

/** A label and its one-line note on the left, a control or value on the right. */
export function SettingsRow({
  label,
  note,
  noteId,
  children,
}: {
  label: ReactNode
  note?: ReactNode
  noteId?: string
  children?: ReactNode
}) {
  return (
    <div className="settings-row">
      <div className="settings-row-text">
        {label}
        {note && (
          <span id={noteId} className="settings-row-note">
            {note}
          </span>
        )}
      </div>
      {children}
    </div>
  )
}
