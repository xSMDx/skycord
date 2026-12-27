// A throwaway certificate and key for the made-up host a.example, used only by
// the fetcher tests against a server on 127.0.0.1. It is a test-only key that
// protects nothing. Valid for 100 years so the tests do not start failing.
export const TEST_CERT = `-----BEGIN CERTIFICATE-----
MIIBlDCCATugAwIBAgIURT7K0oXGXDVHa2MT6IANqgm0EAUwCgYIKoZIzj0EAwIw
FDESMBAGA1UEAwwJYS5leGFtcGxlMCAXDTI2MTIyNzAwMDIxMloYDzIxMjYxMjAz
MDAwMjEyWjAUMRIwEAYDVQQDDAlhLmV4YW1wbGUwWTATBgcqhkjOPQIBBggqhkjO
PQMBBwNCAATFUNE7/bje4/ZVWE3GjTzY9qaLIs0mOlaD6tmjflqDJ6wb9M8tNoam
SYiNaKvCEt1W/sXgXqesktFLIOUM8z6lo2kwZzAdBgNVHQ4EFgQUdXsJxHUDbbni
ih0uuDKOo92Kt10wHwYDVR0jBBgwFoAUdXsJxHUDbbniih0uuDKOo92Kt10wDwYD
VR0TAQH/BAUwAwEB/zAUBgNVHREEDTALgglhLmV4YW1wbGUwCgYIKoZIzj0EAwID
RwAwRAIgT4RWrJv/609TVewX+nnPE3GENL38maol0Htl2Ra4pmECICDZpBEFvXrm
9hYzRSi+0MtCyYWZ4MBSb69ADv6+Fz1i
-----END CERTIFICATE-----
`

export const TEST_KEY = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQg9GdyrbiCkIO2bGuT
CEMEqqqngzC8ZdmIb5NdCdno8fmhRANCAATFUNE7/bje4/ZVWE3GjTzY9qaLIs0m
OlaD6tmjflqDJ6wb9M8tNoamSYiNaKvCEt1W/sXgXqesktFLIOUM8z6l
-----END PRIVATE KEY-----
`
