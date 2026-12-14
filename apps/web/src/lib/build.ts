import { parseWebBuild, type WebBuild } from '@corvus/shared/build'

const stamp: unknown = import.meta.env.CORVUS_WEB_BUILD

/** Null where the bundle wasn't stamped, as in tests. */
export const webBuild: WebBuild | null = parseWebBuild(stamp)
