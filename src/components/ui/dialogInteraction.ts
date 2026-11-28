import { createContext } from 'react'

/** Keep the dialog open while an enclosing workflow handles focus outside it. */
export const DialogBackgroundFocusContext = createContext(false)
