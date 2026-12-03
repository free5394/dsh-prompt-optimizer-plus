/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 两个 project 分别覆盖两侧运行时：
 * - node：契约、脚本与宿主逻辑（无 DOM）
 * - jsdom：客户端半区与 ModuleLoader 交付形态
 */
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'node',
          environment: 'node',
          include: ['tests/unit/**/*.spec.ts', 'tests/host/**/*.spec.ts'],
        },
      },
      {
        test: {
          name: 'client',
          environment: 'jsdom',
          include: ['tests/client/**/*.spec.ts'],
        },
      },
    ],
  },
})
