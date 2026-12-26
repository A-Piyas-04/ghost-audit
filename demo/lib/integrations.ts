// Task sync integration settings for the board.
export const integration = {
  provider: 'clinic-calendar',
  enabled: process.env.NEXT_PUBLIC_TASK_SYNC === 'on',
}
