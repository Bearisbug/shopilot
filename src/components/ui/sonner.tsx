"use client"

import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"

const Toaster = ({ ...props }: ToasterProps) => {
  return (
    <Sonner
      theme="system"
      className="toaster group"
      icons={{
        success: (
          <CircleCheckIcon className="size-4 text-(--aui-success)" />
        ),
        info: (
          <InfoIcon className="size-4 text-(--aui-info)" />
        ),
        warning: (
          <TriangleAlertIcon className="size-4 text-(--aui-warning)" />
        ),
        error: (
          <OctagonXIcon className="size-4 text-destructive" />
        ),
        loading: (
          <Loader2Icon className="size-4 animate-spin" />
        ),
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--semantic-radius-lg)",
        } as React.CSSProperties
      }
      offset={{ top: 16 }}
      mobileOffset={{ top: 16 }}
      toastOptions={{
        classNames: {
          toast: "cn-toast shadow-float!",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
