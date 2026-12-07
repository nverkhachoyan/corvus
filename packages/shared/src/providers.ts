/** `id: 'default'` delegates model selection to the provider's own configuration. */
export type ModelOptionDto = {
  id: string
  label: string
  note?: string
  resolved?: string
  efforts?: string[]
  fastMode?: boolean
}

export type ProviderDto = {
  id: string
  label: string
  available: boolean
  detail: string
  models: ModelOptionDto[]
  fastModeUnavailable?: string
  images?: boolean
}
