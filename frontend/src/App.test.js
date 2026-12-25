// frontend/src/App.test.js
import React from 'react';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import App from './App';

// Mock fetch globally
beforeEach(() => {
    global.fetch = jest.fn((url) => {
        if (url.includes('/api/v1/capabilities')) {
            return Promise.resolve({
                ok: true,
                json: () => Promise.resolve({
                    harvesterVersion: '1.6.0',
                    hasAdvancedPower: true,
                    hasForklift: true,
                }),
            });
        }
        if (url.includes('/api/v1/forklift/availability')) {
            return Promise.resolve({
                ok: true,
                json: () => Promise.resolve({ available: true }),
            });
        }
        // Default: return empty array for all list endpoints
        return Promise.resolve({
            ok: true,
            json: () => Promise.resolve([]),
        });
    });
});

afterEach(() => {
    jest.restoreAllMocks();
});

describe('App', () => {
    test('renders the main dashboard with Migration Plans tab', async () => {
        render(<App />);
        await waitFor(() => {
            expect(screen.getByText('Migration Plans')).toBeInTheDocument();
        });
    });

    test('renders all navigation tabs', async () => {
        render(<App />);
        await waitFor(() => {
            expect(screen.getByText('Migration Plans')).toBeInTheDocument();
            expect(screen.getByText('vCenter Sources')).toBeInTheDocument();
            expect(screen.getByText('OVA Sources')).toBeInTheDocument();
            expect(screen.getByText('About')).toBeInTheDocument();
        });
    });

    test('switches to vCenter Sources tab', async () => {
        render(<App />);
        await waitFor(() => {
            fireEvent.click(screen.getByText('vCenter Sources'));
        });
        await waitFor(() => {
            // The sources page has subtabs for VM Import Controller and Forklift
            expect(screen.getByText('VM Import Controller')).toBeInTheDocument();
            expect(screen.getByText('Forklift')).toBeInTheDocument();
        });
    });

    test('switches to Forklift subtab and shows providers', async () => {
        render(<App />);
        await waitFor(() => {
            fireEvent.click(screen.getByText('vCenter Sources'));
        });
        await waitFor(() => {
            fireEvent.click(screen.getByText('Forklift'));
        });
        await waitFor(() => {
            expect(screen.getByText('Forklift vSphere Providers')).toBeInTheDocument();
        });
    });

    test('OVA Sources tab has Forklift subtab', async () => {
        render(<App />);
        await waitFor(() => {
            fireEvent.click(screen.getByText('OVA Sources'));
        });
        await waitFor(() => {
            // OVA Sources page should have subtabs
            expect(screen.getByText('VM Import Controller')).toBeInTheDocument();
            expect(screen.getByText('Forklift')).toBeInTheDocument();
        });
        // Switch to Forklift subtab
        await waitFor(() => {
            fireEvent.click(screen.getByText('Forklift'));
        });
        await waitFor(() => {
            expect(screen.getByText('Forklift OVA Providers')).toBeInTheDocument();
        });
    });

    test('switches to About page', async () => {
        render(<App />);
        await waitFor(() => {
            fireEvent.click(screen.getByText('About'));
        });
        await waitFor(() => {
            expect(screen.getByText('About VM Import UI')).toBeInTheDocument();
        });
    });
});

describe('Create plan wizard: destination VM name conflict', () => {
    const meta = (name, namespace) => ({ metadata: { name, namespace, uid: `${namespace}-${name}` } });
    const vcenterVm = (name) => ({
        name: 'dc1',
        type: 'datacenter',
        children: [{ id: 'vm-1', name, type: 'VirtualMachine' }],
    });

    const mockApi = (overrides) => {
        const responses = {
            '/api/v1/capabilities': { harvesterVersion: 'v1.6.0', hasAdvancedPower: true },
            '/api/v1/forklift/availability?namespace=forklift': { available: true, defaultNamespace: 'forklift' },
            '/api/v1/harvester/namespaces': [meta('prod')],
            ...overrides,
        };
        global.fetch = jest.fn((url) => Promise.resolve({
            ok: true,
            json: () => Promise.resolve(responses[url] ?? []),
        }));
    };

    const openWizard = async () => {
        render(<App />);
        fireEvent.click(await screen.findByRole('button', { name: 'Create' }));
        fireEvent.change(screen.getByText('Plan Name').nextElementSibling, { target: { value: 'plan-1' } });
    };

    const selectSource = async (value) => {
        const option = await screen.findByRole('option', { name: new RegExp(`${value}$`) });
        fireEvent.change(option.closest('select'), { target: { value } });
    };

    const selectNamespace = async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Next' }));
        const option = await screen.findByRole('option', { name: 'prod' });
        fireEvent.change(option.closest('select'), { target: { value: 'prod' } });
        await waitFor(() => {
            expect(global.fetch).toHaveBeenCalledWith('/api/v1/harvester/virtualmachines/prod');
        });
        // The mocked responses settle before the next macrotask, so the VM list is rendered after this.
        await act(() => new Promise(resolve => setTimeout(resolve, 0)));
    };

    const expectConflict = async (name) => {
        expect(await screen.findByText(new RegExp(`A VM with the name "${name}" already exists`))).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    };

    test.each(['web-01', 'Web-01'])('OVA source "%s" reports the conflict', async (name) => {
        mockApi({
            '/api/v1/harvester/ovasources': [meta('ova-src', 'default')],
            '/api/v1/harvester/virtualmachines/prod': [meta('web-01', 'prod')],
        });
        await openWizard();
        fireEvent.click(screen.getByLabelText('OVA File'));
        await selectSource('default/ova-src');
        fireEvent.change(screen.getByPlaceholderText('e.g. My-Imported-OVA'), { target: { value: name } });
        await selectNamespace();
        await expectConflict('web-01');
    });

    test.each(['web-01', 'WEB-01'])('vCenter VM "%s" reports the conflict', async (name) => {
        mockApi({
            '/api/v1/harvester/vmwaresources': [meta('vc', 'default')],
            '/api/v1/vcenter/inventory/default/vc': vcenterVm(name),
            '/api/v1/harvester/virtualmachines/prod': [meta('web-01', 'prod')],
        });
        await openWizard();
        await selectSource('default/vc');
        fireEvent.click(await screen.findByText(name));
        await selectNamespace();
        await expectConflict('web-01');
    });

    test('vCenter VM with a free name can continue', async () => {
        mockApi({
            '/api/v1/harvester/vmwaresources': [meta('vc', 'default')],
            '/api/v1/vcenter/inventory/default/vc': vcenterVm('web-02'),
            '/api/v1/harvester/virtualmachines/prod': [meta('web-01', 'prod')],
        });
        await openWizard();
        await selectSource('default/vc');
        fireEvent.click(await screen.findByText('web-02'));
        await selectNamespace();
        expect(screen.getByText('Target Namespace')).toBeInTheDocument();
        expect(screen.queryByText(/already exists in this namespace/)).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
        fireEvent.click(screen.getByRole('button', { name: 'Next' }));
        expect(screen.queryByText('Target Namespace')).not.toBeInTheDocument();
    });

    test('Forklift checks the target name, not the source name', async () => {
        mockApi({
            '/api/v1/forklift/providers': [{ ...meta('vc', 'forklift'), spec: { type: 'vsphere' } }],
            '/api/v1/forklift/inventory/forklift/vc': vcenterVm('Web 01'),
            '/api/v1/harvester/virtualmachines/prod': [meta('custom-web', 'prod')],
        });
        await openWizard();
        await waitFor(() => expect(screen.getByLabelText('Forklift')).toBeEnabled());
        fireEvent.click(screen.getByLabelText('Forklift'));
        await selectSource('forklift/vc');
        fireEvent.click(await screen.findByText('Web 01'));
        const target = await screen.findByPlaceholderText('Enter RFC-1123 compliant name');
        await waitFor(() => expect(target).toHaveValue('web-01'));
        fireEvent.change(target, { target: { value: 'custom-web' } });
        await selectNamespace();
        await expectConflict('custom-web');
    });
});
