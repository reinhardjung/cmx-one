import { contractSuite } from '../contract/suite';
import { httpHarness } from './helpers';

/** Vertragstests über den produktiven HTTP-Adapter gegen Backend + PostgreSQL (gleiche Fälle wie Mock). */
contractSuite(httpHarness);
