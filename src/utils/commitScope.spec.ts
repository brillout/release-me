import { describe, expect, it } from 'vitest'
import { getScopePackageNames } from './commitScope.ts'

describe('getScopePackageNames()', () => {
  it('returns the package a scope names', () => {
    expect(getScopePackageNames('vike')).toEqual(['vike'])
    expect(getScopePackageNames('@vikejs/hono')).toEqual(['@vikejs/hono'])
  })
  it('returns each package of a list separated by commas', () => {
    expect(getScopePackageNames('@vikejs/hono,@vikejs/h3')).toEqual(['@vikejs/hono', '@vikejs/h3'])
    expect(getScopePackageNames('vike, vike-react')).toEqual(['vike', 'vike-react'])
  })
  it('ignores empty names and duplicates', () => {
    expect(getScopePackageNames('vike,,vike-react,')).toEqual(['vike', 'vike-react'])
    expect(getScopePackageNames('vike,vike')).toEqual(['vike'])
    expect(getScopePackageNames(' , ')).toEqual([])
  })
})
