import { useBuild } from '../../api/settings.ts'
import { webBuild } from '../../lib/build.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { commitView, formatCommitDate, staleWebNote } from './about.logic.ts'

export function AboutSection() {
  const build = useBuild()
  const commit = commitView(build.data)
  const date = commit?.date ? formatCommitDate(commit.date) : null
  const stale = staleWebNote(build.data, webBuild)

  return (
    <section className="settings-group" aria-labelledby="settings-about">
      <h2 id="settings-about" className="settings-group-title">
        About
      </h2>
      {build.error ? (
        <StateLine error>{build.error.message}</StateLine>
      ) : !build.data ? (
        <StateLine>Checking version…</StateLine>
      ) : (
        <dl className="settings-about">
          <div>
            <dt>Version</dt>
            <dd>{build.data.version}</dd>
          </div>
          <div>
            <dt>Commit</dt>
            <dd>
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
      {stale && <p className="settings-help settings-stale">{stale}</p>}
    </section>
  )
}
