import { createFileRoute } from '@tanstack/react-router'
import { HomeView } from '../features/home/HomeView.tsx'

export const Route = createFileRoute('/')({ component: HomeView })
