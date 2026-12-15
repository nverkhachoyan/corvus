import { useBuild } from '../../api/settings.ts'
import { webBuild } from '../../lib/build.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { commitView, formatCommitDate, staleWebNote } from './about.logic.ts'
import { SettingsSection } from './SettingsSection.tsx'

export function AboutSection() {
  const build = useBuild()
  const commit = commitView(build.data)
  const date = commit?.date ? formatCommitDate(commit.date) : null
  const stale = staleWebNote(build.data, webBuild)

  return (
    <SettingsSection
      id="settings-about"
      title="About"
      after={stale && <p className="settings-note settings-warning">{stale}</p>}
    >
      {build.error ? (
        <div className="settings-row">
          <StateLine error>{build.error.message}</StateLine>
        </div>
      ) : !build.data ? (
        <div className="settings-row">
          <StateLine>Checking version…</StateLine>
        </div>
      ) : (
        <dl className="settings-about">
          <div className="settings-row">
            <dt className="settings-row-label">Version</dt>
            <dd className="settings-row-value">{build.data.version}</dd>
          </div>
          <div className="settings-row">
            <dt className="settings-row-label">Commit</dt>
            <dd className="settings-row-value">
              {commit ? (
                <>
                  <a
                    href={commit.url}
                    target="_blank"
                    rel="noreferrer"
                    title={commit.hash}
                    className="settings-commit"
                  >
                    {commit.short}
                  </a>
                  {date && <span> · {date}</span>}
                  {commit.dirty && <span> · local changes</span>}
                </>
              ) : (
                'Unknown'
              )}
            </dd>
          </div>
        </dl>
      )}
    </SettingsSection>
  )
}
