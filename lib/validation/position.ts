import { z } from 'zod';

/** A position in decimal degrees: a series' venue, or a workspace's. */
export const positionSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});
