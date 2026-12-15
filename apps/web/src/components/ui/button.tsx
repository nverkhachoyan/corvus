import { Button as ButtonPrimitive } from '@base-ui/react/button'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from 'cn'

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-sm border border-transparent bg-clip-padding text-md font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-[var(--primary-fill-hover)]',
        outline:
          'border-border bg-card text-foreground hover:bg-muted aria-expanded:bg-muted aria-expanded:text-foreground',
        secondary:
          'bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground',
        ghost:
          'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground aria-expanded:bg-sidebar-accent aria-expanded:text-foreground aria-pressed:bg-sidebar-accent aria-pressed:text-foreground',
        /** Quiet until hovered, then reads as a delete: row-level Remove and Delete buttons. */
        'ghost-destructive':
          'text-muted-foreground hover:border-[var(--danger-line)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] focus-visible:text-[var(--danger)]',
        destructive:
          'bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40',
        link: 'text-primary underline-offset-4 hover:underline',
        /** A link-like action inside running text: ink until hovered. */
        'text-link': 'text-foreground underline-offset-2 hover:text-primary hover:underline',
        plain: 'text-muted-foreground hover:text-foreground',
        'plain-destructive':
          'text-muted-foreground hover:text-[var(--danger)] focus-visible:text-[var(--danger)]',
      },
      size: {
        default:
          'h-8 gap-1.5 px-2.5 pointer-coarse:min-h-10 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
        xs: "h-6 gap-1 px-2 text-sm has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 gap-1 px-2.5 text-sm pointer-coarse:min-h-10 has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: 'h-9 gap-1.5 px-3 pointer-coarse:min-h-11 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
        /** Study mode's footer buttons; their height and padding follow its breakpoints (`.study-btn`). */
        study: 'shrink gap-2 rounded-lg text-lg font-semibold',
        /** Sits in a line of text: no box, the text's own size. */
        inline:
          "h-auto justify-start gap-1 border-0 p-0 text-left text-[length:inherit] font-normal whitespace-normal [&_svg:not([class*='size-'])]:size-[1.1em]",
        icon: 'size-8 pointer-coarse:size-11',
        'icon-xs': "size-6 pointer-coarse:size-10 [&_svg:not([class*='size-'])]:size-3",
        'icon-sm': 'size-7 pointer-coarse:size-11',
        'icon-lg': 'size-9 pointer-coarse:size-11',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
)

function Button({
  className,
  variant = 'default',
  size = 'default',
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
