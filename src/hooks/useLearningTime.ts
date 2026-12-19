import { createContext, useContext } from 'react'

// Display time only. A write records the actual instant of the action.
export const LearningTime = createContext<number | null>(null)

export function useLearningTime() {
  const time = useContext(LearningTime)
  if (time === null) throw new Error('Learning time requires a workspace clock')
  return time
}
