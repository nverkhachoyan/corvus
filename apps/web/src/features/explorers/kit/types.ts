/** What every explorer receives: its parameters, resolved against the catalog (ADR-0012). */
export type ExplorerProps = {
  params: Readonly<Record<string, string>>
}
