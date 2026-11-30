import type { ExplorerName } from '@corvus/shared/explorers'
import { type ComponentType, type LazyExoticComponent, lazy } from 'react'
import type { ExplorerProps } from './kit/types.ts'

type Explorer = ComponentType<ExplorerProps>

/** A component loaded the first time an aside shows it, so the Reader loads only what it needs. */
const load = (importer: () => Promise<Explorer>): LazyExoticComponent<Explorer> =>
  lazy(async () => ({ default: await importer() }))

/** Each catalog entry's component. The type requires one for every name in the catalog. */
export const EXPLORER_COMPONENTS: Record<ExplorerName, LazyExoticComponent<Explorer>> = {
  'disk-geometry': load(() =>
    import('./disk/DiskGeometry.tsx').then((m) => m.DiskGeometryExplorer),
  ),
  'surface-map': load(() => import('./disk/SurfaceMap.tsx').then((m) => m.SurfaceMap)),
  'seq-vs-random': load(() => import('./disk/SeqVsRandom.tsx').then((m) => m.SeqVsRandom)),
  'io-layers': load(() => import('./storage/IoLayers.tsx').then((m) => m.IoLayers)),
  'partition-planner': load(() =>
    import('./storage/PartitionPlanner.tsx').then((m) => m.PartitionPlanner),
  ),
  'fs-group-layout': load(() => import('./filesystem/GroupLayout.tsx').then((m) => m.GroupLayout)),
  'inode-pointers': load(() =>
    import('./filesystem/InodePointers.tsx').then((m) => m.InodePointers),
  ),
  'fs-locality': load(() => import('./filesystem/LocalitySim.tsx').then((m) => m.LocalitySim)),
  'block-size-tradeoff': load(() =>
    import('./filesystem/BlockTradeoff.tsx').then((m) => m.BlockTradeoff),
  ),
  'kernel-create': load(() => import('./kernel/KernelCreate.tsx').then((m) => m.KernelCreate)),
  'vfs-dispatch': load(() => import('./kernel/VfsDispatch.tsx').then((m) => m.VfsDispatch)),
  'stat-fields': load(() => import('./stat/StatExplorer.tsx').then((m) => m.StatExplorer)),
  'mode-decoder': load(() => import('./mode/ModeDecoder.tsx').then((m) => m.ModeDecoder)),
  'mode-walkthrough': load(() =>
    import('./mode/ModeWalkthrough.tsx').then((m) => m.ModeWalkthrough),
  ),
  'statx-mask': load(() => import('./stat/StatxMask.tsx').then((m) => m.StatxMask)),
  'spl-stat-walk': load(() => import('./stat/SplStatWalk.tsx').then((m) => m.SplStatWalk)),
  'statfs-hybrid': load(() => import('./stat/StatfsHybrid.tsx').then((m) => m.StatfsHybrid)),
}
