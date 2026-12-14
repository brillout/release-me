import { describe, expect, it } from 'vitest'
import { getProvenanceWorkflow, isReleaseNpmWorkflow } from './npmRegistry.ts'

describe('getProvenanceWorkflow()', () => {
  const getAttestations = (statement: unknown) => ({
    attestations: [
      { predicateType: 'https://github.com/npm/attestation/tree/main/specs/publish/v0.1' },
      {
        predicateType: 'https://slsa.dev/provenance/v1',
        bundle: { dsseEnvelope: { payload: Buffer.from(JSON.stringify(statement)).toString('base64') } },
      },
    ],
  })
  it('reads the workflow of the SLSA provenance', () => {
    const workflow = {
      ref: 'refs/tags/v0.5.8',
      repository: 'https://github.com/brillout/release-me',
      path: '.github/workflows/release-npm.yml',
    }
    expect(
      getProvenanceWorkflow(getAttestations({ predicate: { buildDefinition: { externalParameters: { workflow } } } })),
    ).toEqual({ repository: 'https://github.com/brillout/release-me', path: '.github/workflows/release-npm.yml' })
  })
  it('no provenance', () => {
    expect(getProvenanceWorkflow(getAttestations({ predicate: {} }))).toBe(null)
    expect(getProvenanceWorkflow({ attestations: [] })).toBe(null)
    expect(getProvenanceWorkflow(null)).toBe(null)
  })
})

describe('isReleaseNpmWorkflow()', () => {
  it('matches default release-npm.yml and custom workflow files', () => {
    const customWorkflow = { fileName: 'release.yml', filePath: '.github/workflows/release.yml' }
    const defaultProvenance = {
      repository: 'https://github.com/brillout/release-me',
      path: '.github/workflows/release-npm.yml',
    }
    const customProvenance = {
      repository: 'https://github.com/Brillout/Release-Me',
      path: '.github/workflows/release.yml',
    }
    expect(isReleaseNpmWorkflow(defaultProvenance, 'brillout/release-me')).toBe(true)
    expect(isReleaseNpmWorkflow(customProvenance, 'brillout/release-me')).toBe(false)
    expect(isReleaseNpmWorkflow(customProvenance, 'brillout/release-me', customWorkflow)).toBe(true)
    expect(isReleaseNpmWorkflow(defaultProvenance, 'brillout/release-me', customWorkflow)).toBe(false)
  })
})
