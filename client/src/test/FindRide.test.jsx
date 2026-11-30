import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { vi } from 'vitest';
import FindRide from '../pages/FindRide.jsx';
import Groups from '../pages/Groups.jsx';
import { api } from '../lib/api.js';

vi.mock('../lib/api.js', () => ({ api: {
  searchTrips: vi.fn(), pickupSpots: vi.fn(), groups: vi.fn(), createGroup: vi.fn(),
} }));

const origin = { id: 'a', label: 'College Ave', campus: 'College Ave', lat: 40.503, lng: -74.4516 };
const destination = { id: 'b', label: 'Busch', campus: 'Busch', lat: 40.5234, lng: -74.4582 };
const localTime = () => {
  const date = new Date(Date.now() + 3600_000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

beforeEach(() => {
  vi.resetAllMocks();
  api.pickupSpots.mockResolvedValue([origin, destination]);
  api.groups.mockResolvedValue([]);
});
function open() {
  render(<MemoryRouter initialEntries={['/find']}><Routes>
    <Route path="/find" element={<FindRide />} />
    <Route path="/groups" element={<Groups />} />
  </Routes></MemoryRouter>);
}
async function submit() {
  await screen.findAllByRole('option', { name: 'College Ave' });
  await userEvent.selectOptions(screen.getByLabelText('Pickup'), origin.label);
  await userEvent.selectOptions(screen.getByLabelText('Destination'), destination.label);
  const time = localTime();
  fireEvent.change(screen.getByLabelText('Departure time'), { target: { value: time } });
  await userEvent.click(screen.getByRole('button', { name: 'Find rides' }));
  return time;
}

it('submits coordinates and shows ordered results with driver, seats, price and trip links', async () => {
  api.searchTrips.mockResolvedValue([
    { id: 'near', origin, destination, departsAt: new Date(Date.now() + 3600_000).toISOString(), posterName: 'First Driver', seatsLeft: 1, pricePerSeatCents: 600 },
    { id: 'later', origin, destination, departsAt: new Date(Date.now() + 4000_000).toISOString(), posterName: 'Second Driver', seatsLeft: 2, pricePerSeatCents: null },
  ]);
  open();
  const time = await submit();
  expect(await screen.findByText('2 rides found')).toBeInTheDocument();
  expect(api.searchTrips).toHaveBeenCalledWith({ originLat: origin.lat, originLng: origin.lng, destLat: destination.lat, destLng: destination.lng, departsAt: new Date(time).toISOString() });
  const cards = screen.getAllByRole('listitem');
  expect(cards[0]).toHaveTextContent('First Driver');
  expect(cards[1]).toHaveTextContent('Second Driver');
  expect(screen.getByText('1 seat left')).toBeInTheDocument();
  expect(screen.getByText('$6.00 / seat')).toBeInTheDocument();
  expect(screen.getByText('Price not set')).toBeInTheDocument();
  expect(screen.getAllByRole('link')[0]).toHaveAttribute('href', '/trips/near');
});

it('offers shared Uber only after an empty search and prefills the existing group flow', async () => {
  api.searchTrips.mockResolvedValue([]);
  open();
  expect(screen.queryByRole('link', { name: 'Share an Uber' })).not.toBeInTheDocument();
  const time = await submit();
  await userEvent.click(await screen.findByRole('link', { name: 'Share an Uber' }));
  expect(screen.getByLabelText('Meeting Spot')).toHaveValue(origin.label);
  expect(screen.getByLabelText('Destination')).toHaveValue(destination.label);
  expect(screen.getByLabelText('Departure Time')).toHaveValue(time);
  expect(api.createGroup).not.toHaveBeenCalled();
});

it('shows search errors without offering an empty-result Uber fallback', async () => {
  api.searchTrips.mockRejectedValue(new Error('Please try again'));
  open();
  await submit();
  expect(await screen.findByRole('alert')).toHaveTextContent('Please try again');
  expect(screen.queryByRole('link', { name: 'Share an Uber' })).not.toBeInTheDocument();
});

it('rejects a past departure before calling the API', async () => {
  open();
  await screen.findAllByRole('option', { name: 'College Ave' });
  await userEvent.selectOptions(screen.getByLabelText('Pickup'), origin.label);
  await userEvent.selectOptions(screen.getByLabelText('Destination'), destination.label);
  fireEvent.change(screen.getByLabelText('Departure time'), { target: { value: '2020-01-01T12:00' } });
  await userEvent.click(screen.getByRole('button', { name: 'Find rides' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('future departure');
  expect(api.searchTrips).not.toHaveBeenCalled();
});
