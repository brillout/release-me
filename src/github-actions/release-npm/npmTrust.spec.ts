import { describe, expect, it } from 'vitest'
import { getOtpRequest, isExpectedTrustedPublisher, isNpmTrustSupported, parseNpmTrustList } from './npmTrust.ts'

describe('parseNpmTrustList()', () => {
  it('parses the JSON objects printed by `$ npm trust list --json`', () => {
    const stdout = [
      '{',
      '  "type": "github",',
      '  "id": "a1",',
      '  "file": "release-npm.yml",',
      '  "repository": "vikejs/vike",',
      '  "permissions": [',
      '    "createPackage"',
      '  ]',
      '}',
      '{',
      '  "type": "gitlab",',
      '  "id": "b2",',
      '  "file": "a } \\" {.yml"',
      '}',
      '',
    ].join('\n')
    expect(parseNpmTrustList(stdout)).toEqual([
      { type: 'github', id: 'a1', file: 'release-npm.yml', repository: 'vikejs/vike', permissions: ['createPackage'] },
      { type: 'gitlab', id: 'b2', file: 'a } " {.yml' },
    ])
  })
  it('no trusted publisher: npm prints nothing (with --json)', () => {
    expect(parseNpmTrustList('')).toEqual([])
    expect(parseNpmTrustList('\n')).toEqual([])
  })
  it('unexpected output', () => {
    expect(parseNpmTrustList('No trust configurations found')).toBe(null)
    expect(parseNpmTrustList('{ "id": "a1"')).toBe(null)
  })
})

describe('isExpectedTrustedPublisher()', () => {
  const expected = { id: 'a1', type: 'github', file: 'release-npm.yml', repository: 'vikejs/vike' }
  it('the trusted publisher of release-npm.yml', () => {
    expect(isExpectedTrustedPublisher(expected, 'vikejs/vike')).toBe(true)
    expect(isExpectedTrustedPublisher({ ...expected, repository: 'VikeJS/Vike' }, 'vikejs/vike')).toBe(true)
    expect(isExpectedTrustedPublisher({ ...expected, permissions: ['createPackage'] }, 'vikejs/vike')).toBe(true)
  })
  it('another trusted publisher', () => {
    for (const other of [
      { ...expected, file: 'release.yml' },
      { ...expected, repository: 'brillout/vike' },
      { ...expected, environment: 'production' },
      { ...expected, permissions: ['createStagedPackage'] },
      { id: 'c3', type: 'gitlab' },
    ]) {
      expect(isExpectedTrustedPublisher(other, 'vikejs/vike')).toBe(false)
    }
  })
  it('matches a custom workflow filename when provided', () => {
    const customWorkflow = { fileName: 'release.yml', filePath: '.github/workflows/release.yml' }
    expect(isExpectedTrustedPublisher({ ...expected, file: 'release.yml' }, 'vikejs/vike', customWorkflow)).toBe(true)
    expect(isExpectedTrustedPublisher(expected, 'vikejs/vike', customWorkflow)).toBe(false)
  })
  it('respects concrete and dynamic job environments on custom workflows', () => {
    const prodWorkflow = {
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      environment: 'production',
    }
    expect(
      isExpectedTrustedPublisher(
        { ...expected, file: 'release.yml', environment: 'production' },
        'vikejs/vike',
        prodWorkflow,
      ),
    ).toBe(true)
    expect(isExpectedTrustedPublisher({ ...expected, file: 'release.yml' }, 'vikejs/vike', prodWorkflow)).toBe(false)
    expect(
      isExpectedTrustedPublisher(
        { ...expected, file: 'release.yml', environment: 'staging' },
        'vikejs/vike',
        prodWorkflow,
      ),
    ).toBe(false)

    const dynamicWorkflow = {
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      environment: 'dynamic' as const,
    }
    expect(
      isExpectedTrustedPublisher(
        { ...expected, file: 'release.yml', environment: 'production' },
        'vikejs/vike',
        dynamicWorkflow,
      ),
    ).toBe(true)
    expect(isExpectedTrustedPublisher({ ...expected, file: 'release.yml' }, 'vikejs/vike', dynamicWorkflow)).toBe(true)
  })
})

describe('getOtpRequest()', () => {
  it('2FA in the browser', () => {
    const output = JSON.stringify({
      error: {
        code: 'EOTP',
        summary: 'This operation requires a one-time password.',
        authUrl: 'https://www.npmjs.com/auth/cli/1',
        doneUrl: 'https://registry.npmjs.org/-/v1/done?authId=1',
      },
    })
    expect(getOtpRequest(output)).toBe('web')
  })
  it('2FA with an authenticator app', () => {
    expect(getOtpRequest('npm error code EOTP\nnpm error This operation requires a one-time password.')).toBe('classic')
  })
  it('another error', () => {
    expect(getOtpRequest('npm error code E404\nnpm error 404 Not Found')).toBe(null)
  })
})

describe('isNpmTrustSupported()', () => {
  it('requires npm >= 11.15.0', () => {
    expect(isNpmTrustSupported('11.15.0')).toBe(true)
    expect(isNpmTrustSupported('11.20.0')).toBe(true)
    expect(isNpmTrustSupported('12.0.0')).toBe(true)
    expect(isNpmTrustSupported('11.14.9')).toBe(false)
    expect(isNpmTrustSupported('10.99.0')).toBe(false)
  })
  it('handles pre-releases and unparsable versions', () => {
    expect(isNpmTrustSupported('11.15.0-pre.1\n')).toBe(true)
    expect(isNpmTrustSupported('')).toBe(false)
  })
})
