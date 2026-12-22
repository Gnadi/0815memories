/**
 * Form fields are named by their visible label. The labels of the child,
 * recipe and other forms stood next to their fields without htmlFor, so a
 * screen reader read only the placeholder, or nothing for a date field.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import '../i18n'

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ encryptionKey: { fake: 'key' } }) }))
vi.mock('../utils/encryptedUpload', () => ({ encryptAndUpload: vi.fn() }))
vi.mock('../utils/devLog', () => ({ devError: vi.fn() }))

import AddKidModal from '../components/admin/AddKidModal'
import RecipeComparisonModal from '../components/recipes/RecipeComparisonModal'

describe('form labels', () => {
  it('name the fields of the child form', () => {
    render(<AddKidModal onClose={() => {}} onSave={() => {}} />)
    expect(screen.getByLabelText('Name')).toHaveAttribute('type', 'text')
    expect(screen.getByLabelText('Birthday')).toHaveAttribute('type', 'date')
  })

  it('name both version pickers of the recipe comparison', () => {
    const versions = [2001, 2010, 2020].map((year) => ({ id: `v${year}`, year, title: 'Soup', ingredients: [] }))
    render(<RecipeComparisonModal versionA={versions[0]} versionB={versions[2]} allVersions={versions} onClose={() => {}} />)
    expect(screen.getByRole('combobox', { name: 'First version' })).toHaveValue('v2001')
    expect(screen.getByRole('combobox', { name: 'Second version' })).toHaveValue('v2020')
  })
})
