import { useSyncExternalStore } from 'react'
import { Toaster as Sonner } from 'sonner'
import { CircleCheckIcon, InfoIcon, Loader2Icon, OctagonXIcon, TriangleAlertIcon, X } from '@/components/ui/icons'
import { getResolvedAppearance, subscribeAppearance } from '@/platform/preferences'
import './notifications.css'

export function Toaster() {
  const resolved = useSyncExternalStore(subscribeAppearance, getResolvedAppearance)
  return (
    <Sonner
      theme={resolved}
      containerAriaLabel="通知"
      className="notifications"
      position="bottom-center"
      offset={32}
      mobileOffset={16}
      gap={12}
      duration={2600}
      closeButton
      toastOptions={{ unstyled: true, className: 'notification', closeButtonAriaLabel: '关闭提示' }}
      icons={{
        success: <CircleCheckIcon />,
        info: <InfoIcon />,
        warning: <TriangleAlertIcon />,
        error: <OctagonXIcon />,
        loading: <Loader2Icon className="animate-spin" />,
        close: <X />,
      }}
    />
  )
}
