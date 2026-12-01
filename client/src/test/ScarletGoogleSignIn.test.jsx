import { render, screen } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import ScarletGoogleSignIn from '../components/ScarletGoogleSignIn.jsx';

vi.mock('../lib/api.js', () => ({ api: { googleSignIn: vi.fn() } }));

describe('ScarletGoogleSignIn', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('renders nothing when VITE_GOOGLE_CLIENT_ID is unset', () => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '');
    const { container } = render(<ScarletGoogleSignIn onSuccess={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByTestId('google-signin')).not.toBeInTheDocument();
  });

  it('renders the Google button container when VITE_GOOGLE_CLIENT_ID is set', () => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'test-google-client-id.apps.googleusercontent.com');
    render(<ScarletGoogleSignIn onSuccess={vi.fn()} />);
    expect(screen.getByTestId('google-signin')).toBeInTheDocument();
  });
});
