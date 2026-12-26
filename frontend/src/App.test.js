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
    jest.useRealTimers();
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
            ok: !responses[url]?.error,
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

    // The mocked responses settle before the next macrotask, so the VM list is rendered after this.
    const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 0)));

    const changeNamespace = async (value) => {
        const option = await screen.findByRole('option', { name: 'prod' });
        fireEvent.change(option.closest('select'), { target: { value } });
        await settle();
    };

    const selectNamespace = async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Next' }));
        await changeNamespace('prod');
        expect(global.fetch).toHaveBeenCalledWith('/api/v1/harvester/virtualmachines/prod');
    };

    const expectConflict = async (name) => {
        expect(await screen.findByText(new RegExp(`"${name}" already exists`))).toBeInTheDocument();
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
        expect(screen.queryByText(/already exists/)).not.toBeInTheDocument();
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

    const openOvaPlan = async (name, overrides) => {
        mockApi({
            '/api/v1/harvester/namespaces': [meta('prod'), meta('dev')],
            '/api/v1/harvester/ovasources': [meta('ova-src', 'default')],
            ...overrides,
        });
        await openWizard();
        fireEvent.click(screen.getByLabelText('OVA File'));
        await selectSource('default/ova-src');
        fireEvent.change(screen.getByPlaceholderText('e.g. My-Imported-OVA'), { target: { value: name } });
        await selectNamespace();
    };

    const openVcenterPlan = async (name, overrides) => {
        mockApi({
            '/api/v1/harvester/vmwaresources': [meta('vc', 'default')],
            '/api/v1/vcenter/inventory/default/vc': vcenterVm(name),
            ...overrides,
        });
        await openWizard();
        await selectSource('default/vc');
        fireEvent.click(await screen.findByText(name));
        await selectNamespace();
    };

    const openForkliftPlan = async (name, overrides) => {
        mockApi({
            '/api/v1/forklift/providers': [{ ...meta('vc', 'forklift'), spec: { type: 'vsphere' } }],
            '/api/v1/forklift/inventory/forklift/vc': vcenterVm(name),
            ...overrides,
        });
        await openWizard();
        await waitFor(() => expect(screen.getByLabelText('Forklift')).toBeEnabled());
        fireEvent.click(screen.getByLabelText('Forklift'));
        await selectSource('forklift/vc');
        fireEvent.click(await screen.findByText(name));
        await selectNamespace();
    };

    const goToReview = () => {
        fireEvent.click(screen.getByRole('button', { name: 'Next' }));
        fireEvent.click(screen.getByRole('button', { name: 'Next' }));
        expect(screen.getByText('Review Plan')).toBeInTheDocument();
    };

    const deferred = () => {
        let resolve, reject;
        const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
        return { promise, resolve, reject };
    };

    const createButton = () => screen.getByRole('button', { name: 'Create Plan' });
    const reviewedName = () => screen.getByText('Destination VM Name:').parentElement.textContent;
    const planRequest = (path = '/api/v1/plans') => global.fetch.mock.calls.find(([url, options]) => url === path && options?.method === 'POST');
    const useNameButton = () => screen.queryByRole('button', { name: 'Use this name' });
    const back = () => fireEvent.click(screen.getByRole('button', { name: 'Back' }));

    test.each([
        ['web-02', 'web-02'],
        ['Web-02', 'web-02 (original: Web-02)'],
    ])('review shows the destination name for OVA "%s"', async (name, expected) => {
        await openOvaPlan(name);
        goToReview();
        expect(reviewedName()).toBe(`Destination VM Name: ${expected}`);
    });

    test('review shows the lowercased name for a vCenter VM', async () => {
        await openVcenterPlan('WEB-02');
        goToReview();
        expect(reviewedName()).toBe('Destination VM Name: web-02 (original: WEB-02)');
    });

    test('review shows the Forklift target name next to the source name', async () => {
        await openForkliftPlan('Web 01');
        goToReview();
        expect(reviewedName()).toBe('Destination VM Name: web-01 (original: Web 01)');
    });

    test('a plan cannot be created until the VM list has loaded', async () => {
        const prod = deferred();
        await openOvaPlan('web-02', { '/api/v1/harvester/virtualmachines/prod': prod.promise });
        goToReview();
        expect(createButton()).toBeDisabled();
        expect(screen.getByText(/Checking existing VM names/)).toBeInTheDocument();

        prod.resolve([meta('web-01', 'prod')]);
        await settle();
        expect(createButton()).toBeEnabled();
        expect(screen.queryByText(/Checking existing VM names/)).not.toBeInTheDocument();
    });

    test('a conflict found on the review step blocks the plan', async () => {
        const prod = deferred();
        await openOvaPlan('web-01', { '/api/v1/harvester/virtualmachines/prod': prod.promise });
        goToReview();
        prod.resolve([meta('web-01', 'prod')]);
        await settle();
        expect(screen.getByText(/"web-01" already exists/)).toBeInTheDocument();
        expect(createButton()).toBeDisabled();
    });

    test('changing the namespace clears the previous VM names', async () => {
        await openOvaPlan('web-01', {
            '/api/v1/harvester/virtualmachines/prod': [meta('web-01', 'prod')],
            '/api/v1/harvester/virtualmachines/dev': deferred().promise,
        });
        await expectConflict('web-01');
        await changeNamespace('dev');
        expect(screen.queryByText(/already exists/)).not.toBeInTheDocument();
    });

    test('a late response for the previous namespace is ignored', async () => {
        const prod = deferred();
        await openOvaPlan('web-01', { '/api/v1/harvester/virtualmachines/prod': prod.promise });
        await changeNamespace('dev');
        prod.resolve([meta('web-01', 'prod')]);
        await settle();
        expect(screen.queryByText(/already exists/)).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
    });

    test('a failed VM list warns the user and still allows the plan', async () => {
        await openOvaPlan('web-01', {
            '/api/v1/harvester/virtualmachines/prod': [meta('web-01', 'prod')],
            '/api/v1/harvester/virtualmachines/dev': { error: 'Failed to list VirtualMachines' },
        });
        await expectConflict('web-01');
        await changeNamespace('dev');
        expect(screen.getByText(/the VM name was not checked/)).toBeInTheDocument();
        expect(screen.queryByText(/already exists/)).not.toBeInTheDocument();
        goToReview();
        expect(screen.getByText(/the VM name was not checked/)).toBeInTheDocument();
        fireEvent.click(createButton());
        await settle();
        expect(planRequest()).toBeDefined();
    });

    test('a new namespace needs no check and the plan is created in it', async () => {
        await openOvaPlan('web-01', { '/api/v1/harvester/virtualmachines/prod': [meta('web-01', 'prod')] });
        await changeNamespace('create_new');
        fireEvent.change(screen.getByPlaceholderText('Enter new namespace name'), { target: { value: 'fresh' } });
        expect(global.fetch).not.toHaveBeenCalledWith('/api/v1/harvester/virtualmachines/create_new');
        goToReview();
        expect(createButton()).toBeEnabled();
        fireEvent.click(createButton());
        await settle();
        expect(JSON.parse(planRequest()[1].body).metadata.namespace).toBe('fresh');
    });

    test('a new namespace can be chosen while the previous VM list is loading', async () => {
        await openOvaPlan('web-01', { '/api/v1/harvester/virtualmachines/prod': deferred().promise });
        await changeNamespace('create_new');
        goToReview();
        expect(createButton()).toBeEnabled();
        expect(screen.queryByText(/Checking existing VM names/)).not.toBeInTheDocument();
    });

    test('a late failure for the previous namespace is ignored', async () => {
        const prod = deferred();
        await openOvaPlan('web-01', { '/api/v1/harvester/virtualmachines/prod': prod.promise });
        await changeNamespace('dev');
        prod.reject(new Error('network'));
        await settle();
        expect(screen.queryByText(/the VM name was not checked/)).not.toBeInTheDocument();
    });

    test('a VM list that takes 15 seconds counts as failed, but a later response is used', async () => {
        const dev = deferred();
        await openOvaPlan('web-01', { '/api/v1/harvester/virtualmachines/dev': dev.promise });
        const select = screen.getByRole('option', { name: 'dev' }).closest('select');
        jest.useFakeTimers();
        fireEvent.change(select, { target: { value: 'dev' } });
        act(() => { jest.advanceTimersByTime(14999); });
        expect(screen.queryByText(/the VM name was not checked/)).not.toBeInTheDocument();
        act(() => { jest.advanceTimersByTime(1); });
        expect(screen.getByText(/the VM name was not checked/)).toBeInTheDocument();
        jest.useRealTimers();
        goToReview();
        expect(createButton()).toBeEnabled();

        dev.resolve([meta('web-01', 'dev')]);
        await settle();
        await screen.findByText(/"web-01" already exists/);
        expect(screen.queryByText(/the VM name was not checked/)).not.toBeInTheDocument();
        expect(createButton()).toBeDisabled();
    });

    test.each(['namespace change', 'unmount'])('the VM list timer is cleared on %s', async (cause) => {
        await openOvaPlan('web-01', { '/api/v1/harvester/virtualmachines/dev': deferred().promise });
        const select = screen.getByRole('option', { name: 'dev' }).closest('select');
        jest.useFakeTimers();
        fireEvent.change(select, { target: { value: 'dev' } });
        expect(jest.getTimerCount()).toBe(1);
        if (cause === 'unmount') fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        else fireEvent.change(select, { target: { value: 'create_new' } });
        expect(jest.getTimerCount()).toBe(0);
    });

    test('an OVA conflict offers a free name and uses it in the plan', async () => {
        await openOvaPlan('Web-01', { '/api/v1/harvester/virtualmachines/prod': [meta('web-01', 'prod'), meta('web-01-2', 'prod')] });
        expect(screen.getByText(/"web-01" already exists.*Try "web-01-3"/)).toBeInTheDocument();
        fireEvent.click(useNameButton());
        expect(screen.queryByText(/already exists/)).not.toBeInTheDocument();
        expect(useNameButton()).not.toBeInTheDocument();
        goToReview();
        expect(reviewedName()).toBe('Destination VM Name: web-01-3');
        fireEvent.click(createButton());
        await settle();
        expect(JSON.parse(planRequest()[1].body).spec.virtualMachineName).toBe('web-01-3');
    });

    test('a Forklift conflict offers a free target name that is kept', async () => {
        await openForkliftPlan('Web 01', { '/api/v1/harvester/virtualmachines/prod': [meta('web-01', 'prod')] });
        fireEvent.click(useNameButton());
        back();
        expect(screen.getByPlaceholderText('Enter RFC-1123 compliant name')).toHaveValue('web-01-2');
        fireEvent.click(screen.getByRole('button', { name: 'Next' }));
        goToReview();
        fireEvent.click(createButton());
        await settle();
        expect(JSON.parse(planRequest('/api/v1/forklift/plans')[1].body).vms[0]).toMatchObject({ name: 'Web 01', targetName: 'web-01-2' });
    });

    test.each([
        ['vCenter', openVcenterPlan],
        ['Forklift', openForkliftPlan],
    ])('a %s VM that keeps its source name only gets namespace advice', async (_, openPlan) => {
        await openPlan('web-01', { '/api/v1/harvester/virtualmachines/prod': [meta('web-01', 'prod')] });
        expect(screen.getByText(/The name comes from the source VM\. Choose a different namespace\.$/)).toBeInTheDocument();
        expect(useNameButton()).not.toBeInTheDocument();
    });

    test('the first step explains the conflict and lets the user reach the namespace', async () => {
        await openVcenterPlan('web-01', { '/api/v1/harvester/virtualmachines/prod': [meta('web-01', 'prod')] });
        back();
        expect(screen.getByText(/"web-01" already exists.*Choose a different namespace in the next step/)).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Next' }));
        expect(screen.getByText('Target Namespace')).toBeInTheDocument();
        await expectConflict('web-01');
    });

    test('a conflict found after the namespace step points back to it', async () => {
        const prod = deferred();
        await openVcenterPlan('web-01', { '/api/v1/harvester/virtualmachines/prod': prod.promise });
        goToReview();
        prod.resolve([meta('web-01', 'prod')]);
        await settle();
        expect(screen.getByText(/Go back to Configuration and choose a different namespace/)).toBeInTheDocument();
    });
});
