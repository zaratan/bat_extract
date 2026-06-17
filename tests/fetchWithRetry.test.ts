import { fetchWithRetry } from '../src/utils/fetchWithRetry.js';

const mockFetch = jest.fn() as jest.MockedFunction<typeof globalThis.fetch>;

describe('fetchWithRetry', () => {
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    globalThis.fetch = mockFetch;
    mockFetch.mockReset();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  // Options communes : timeout long (le mock répond avant l'abort), délai zéro entre tentatives
  const fastOptions = { timeoutMs: 5000, retryCount: 2, retryDelayMs: 0 };

  it('(a) succès au 1er essai', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      statusText: 'OK',
    } as Awaited<ReturnType<typeof fetch>>);

    const response = await fetchWithRetry('https://example.com', fastOptions);

    expect(response.status).toBe(200);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('(b) throw réseau puis succès à la 2e tentative', async () => {
    mockFetch
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: 'OK',
      } as Awaited<ReturnType<typeof fetch>>);

    const response = await fetchWithRetry('https://example.com', fastOptions);

    expect(response.status).toBe(200);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('(c) 503 puis 200', async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        statusText: 'Service Unavailable',
      } as Awaited<ReturnType<typeof fetch>>)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: 'OK',
      } as Awaited<ReturnType<typeof fetch>>);

    const response = await fetchWithRetry('https://example.com', fastOptions);

    expect(response.status).toBe(200);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("(d) abandon après N tentatives qui throwent → rejet de la promesse", async () => {
    const networkError = new Error('Network error');
    mockFetch.mockRejectedValue(networkError);

    await expect(
      fetchWithRetry('https://example.com', fastOptions)
    ).rejects.toThrow('Network error');

    // 1 essai initial + 2 re-tentatives = 3 appels total
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it("(e) un 404 n'est PAS retenté (fetch appelé une seule fois)", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 404,
      statusText: 'Not Found',
    } as Awaited<ReturnType<typeof fetch>>);

    const response = await fetchWithRetry('https://example.com', fastOptions);

    expect(response.status).toBe(404);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('(f) 5xx à toutes les tentatives → retourne la dernière Response sans rejeter', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 503,
      statusText: 'Service Unavailable',
    } as Awaited<ReturnType<typeof fetch>>);

    // Ne doit PAS throw : le contrat est de retourner la 5xx finale
    // (les callers vérifient response.ok eux-mêmes).
    const response = await fetchWithRetry('https://example.com', fastOptions);

    expect(response.status).toBe(503);
    // 1 essai initial + 2 re-tentatives = 3 appels total
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });
});
