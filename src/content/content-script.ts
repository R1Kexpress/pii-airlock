import { matchSite } from '../sites/config';
import { startAirlock } from './airlock';
import { pingBackground } from './messaging';

pingBackground();

const site = matchSite(location.hostname);
if (site) startAirlock(site);
