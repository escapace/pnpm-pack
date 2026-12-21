import { escapace } from 'oxlint-config-escapace'

export default escapace({
  rules: {
    'depend/ban-dependencies': ['error', { allowed: ['fs-extra', 'find-up', 'execa'] }],
  },
})
