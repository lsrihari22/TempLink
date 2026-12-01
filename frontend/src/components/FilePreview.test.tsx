import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import FilePreview from './FilePreview'

describe('FilePreview', () => {
  it('shows a thumbnail for an image file in memory', async () => {
    render(<FilePreview file={new File(['x'], 'photo.png', { type: 'image/png' })} name="photo.png" />)
    expect(await screen.findByAltText('Preview of photo.png')).toBeInTheDocument()
  })

  it('falls back to the type icon when the browser cannot display the image', async () => {
    render(<FilePreview file={new File(['not really a jpeg'], 'trip.jpg', { type: 'image/jpeg' })} name="trip.jpg" />)
    fireEvent.error(await screen.findByAltText('Preview of trip.jpg'))
    expect(screen.queryByAltText('Preview of trip.jpg')).not.toBeInTheDocument()
    expect(screen.getByText('jpg')).toBeInTheDocument() // icon tile with the extension
  })

  it('shows a lock for locked files and a type icon when there is no file', () => {
    const { rerender } = render(<FilePreview locked />)
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    rerender(<FilePreview name="data.csv" mimeType="text/csv" />)
    expect(screen.getByText('csv')).toBeInTheDocument()
  })
})
