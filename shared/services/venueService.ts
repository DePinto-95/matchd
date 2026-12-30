import type { SupabaseClient } from '@supabase/supabase-js';
import { BookingStatus } from '../enums';
import { Booking, Venue } from '../types';
import { MutationResult } from './types';

export const createVenueService = (supabase: SupabaseClient) => ({
  getById: async (id: string): Promise<Venue | null> => {
    const { data } = await supabase.from('venues').select('*').eq('id', id).single();
    return data ?? null;
  },

  getIdByOwner: async (ownerId: string): Promise<string | null> => {
    const { data } = await supabase.from('venues').select('id').eq('owner_id', ownerId).single();
    return data?.id ?? null;
  },

  listBookings: async (venueId: string): Promise<Booking[]> => {
    const { data } = await supabase
      .from('bookings')
      .select('*, matches(*), profiles:booked_by(*)')
      .eq('venue_id', venueId)
      .order('starts_at', { ascending: true });
    return data ?? [];
  },

  updateBookingStatus: async (
    bookingId: string,
    status: BookingStatus
  ): Promise<MutationResult> => {
    // An UPDATE that RLS filters out affects zero rows without raising an
    // error, so ask for the row back and treat "none" as a failure (MD-38).
    const { data, error } = await supabase
      .from('bookings')
      .update({ status })
      .eq('id', bookingId)
      .select('id')
      .maybeSingle();
    if (error) return { error };
    return { error: data ? null : { message: 'Booking not found or not yours to update' } };
  },
});

export type VenueService = ReturnType<typeof createVenueService>;
