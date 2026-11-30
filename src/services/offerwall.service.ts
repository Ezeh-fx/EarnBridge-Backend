import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';

export const AYET_OFFERWALL_BASE_URL = 'https://offerwall.ayet.io/offers';

const buildAyetLink = (publicId: string): string => {
  if (!env.AYET_ADSLOT_ID) {
    throw AppError.serviceUnavailable(
      'OFFERWALL_NOT_CONFIGURED',
      'Offerwall is not configured'
    );
  }

  const url = new URL(AYET_OFFERWALL_BASE_URL);
  url.searchParams.set('adSlot', env.AYET_ADSLOT_ID);
  url.searchParams.set('externalIdentifier', publicId);
  return url.toString();
};

const buildOfferwallAdLink = (publicId: string): string => {
  if (!env.OFFERWALLAD_WALL_URL) {
    throw AppError.serviceUnavailable(
      'OFFERWALL_NOT_CONFIGURED',
      'Offerwall is not configured'
    );
  }

  const url = new URL(env.OFFERWALLAD_WALL_URL);
  url.searchParams.set('uid', publicId);
  return url.toString();
};

export const buildOfferwallLink = (publicId: string): string => {
  if (env.OFFERWALL_PROVIDER === 'offerwallad') {
    return buildOfferwallAdLink(publicId);
  }
  return buildAyetLink(publicId);
};
