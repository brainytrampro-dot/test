import { Injectable } from '@angular/core';
import { FormControl, FormGroup, Validators } from '@angular/forms';
import { BehaviorSubject, Observable, Subject, merge, of } from 'rxjs';
import { distinctUntilChanged, map, shareReplay, startWith, switchMap, takeUntil } from 'rxjs/operators';
import {
  ActivitySector,
  ActivitySectorType,
  CodeLabel,
  CustomerData,
} from '@core/models';
import { RefCustomerProfession } from '@core/models/RefCustomerProfession';
import { ReferentialService } from '@core/services';
import { SelectSearchService } from '@loan-dossier/services/select.service';
import { Status } from '@loan-dossier/constants';

export type CustomerType = 'CLIPRI' | 'CLIPRO' | '';

export interface CustomerFormConfig {
  customerData: CustomerData;
  employer: FormGroup;

  market: string;
  marketItem: string;
  segmentClient?: string;
  isMRE: boolean;

  initialCustomerType: CustomerType;
  effectiveCustomerType: CustomerType;

  customerHasNonSegment: boolean;
  showSeparation: boolean;
  showProfessionList: boolean;
  showContractType: boolean;

  professionFilterControl: FormControl;
  filteredProfessions$: Observable<RefCustomerProfession[]>;
  activitySector$: Observable<CodeLabel[]>;
}

export interface CustomerConfigOptions {
  customerData: CustomerData;
  employerForm: FormGroup;
  allActivitiesSectors$: Observable<ActivitySector[]>;
  dossierCodeStatus?: string;
  destroy$: Subject<void>;
  /** Uniquement pour le client principal afin de synchroniser dossierStore.typeClient$ */
  onCustomerTypeChange?: (type: CustomerType) => void;
}

@Injectable({
  providedIn: 'root',
})
export class CustomerFormConfigService {
  constructor(
    private readonly refService: ReferentialService,
    private readonly selectService: SelectSearchService
  ) {}

  /**
   * Construit et active toute la logique réactive pour UN SEUL client (nominal ou joint).
   */
  buildConfig(options: CustomerConfigOptions): CustomerFormConfig {
    const {
      customerData,
      employerForm,
      allActivitiesSectors$,
      dossierCodeStatus,
      destroy$,
      onCustomerTypeChange,
    } = options;

    const rawMarket = customerData?.personalInfo?.market ?? '';
    const market = rawMarket.slice(-1);
    const marketItem = rawMarket.split('/')[1] ?? '';
    const segmentClient = customerData?.personalInfo?.segment;
    const isMRE = customerData?.personalInfo?.residenceCountry !== 'MAROC';

    const customerHasNonSegment = this.computeHasNonSegment(market, marketItem, segmentClient, isMRE);
    const showSeparation = ['02', '03'].includes(marketItem);
    const initialCustomerType = this.resolveInitialCustomerType(market, marketItem, segmentClient, isMRE);

    const customerTypeSubject$ = new BehaviorSubject<CustomerType>(initialCustomerType);

    const activitySector$ = customerTypeSubject$.pipe(
      distinctUntilChanged(),
      switchMap((type) => this.resolveActivitySectors(type, allActivitiesSectors$)),
      shareReplay({ bufferSize: 1, refCount: true })
    );

    const professionFilterControl = new FormControl('');
    const baseCustomerTypeForProfessions: CustomerType =
      rawMarket.includes('PRI') ? 'CLIPRI' : 'CLIPRO';
    const professions$ = this.refService.getAllCustomerProfessions(baseCustomerTypeForProfessions);

    const config: CustomerFormConfig = {
      customerData,
      employer: employerForm,
      market,
      marketItem,
      segmentClient,
      isMRE,
      initialCustomerType,
      effectiveCustomerType: initialCustomerType,
      customerHasNonSegment,
      showSeparation,
      showProfessionList: false,
      showContractType: false,
      professionFilterControl,
      filteredProfessions$: this.selectService.filterOptions(
        professions$ ?? of([]),
        professionFilterControl,
        'designation'
      ),
      activitySector$,
    };

    // 1. Validator sur cutomerType si segment non déterminé
    this.syncCustomerTypeValidator(config);

    // 2. Écoute des changements du formulaire (cutomerType & separation)
    const cutomerTypeCtrl = employerForm.get('cutomerType');
    const separationCtrl = employerForm.get('separation');

    merge(
      cutomerTypeCtrl?.valueChanges ?? of(null),
      separationCtrl?.valueChanges ?? of(null)
    )
      .pipe(startWith(null), takeUntil(destroy$))
      .subscribe(() => {
        this.recomputeDynamicState(config, rawMarket, dossierCodeStatus, customerTypeSubject$, onCustomerTypeChange);
      });

    return config;
  }

  /**
   * Recalcule tout l'état dépendant des valeurs du formulaire d'un client.
   */
  private recomputeDynamicState(
    config: CustomerFormConfig,
    rawMarket: string,
    dossierCodeStatus: string | undefined,
    customerTypeSubject$: BehaviorSubject<CustomerType>,
    onCustomerTypeChange?: (type: CustomerType) => void
  ): void {
    const formSelectedType = config.employer.get('cutomerType')?.value as CustomerType | null;
    const separation = config.employer.get('separation')?.value as boolean | null;

    // Type effectif : choix formulaire s'il existe, sinon type déduit du marché/segment
    const effectiveType: CustomerType =
      formSelectedType === 'CLIPRI' || formSelectedType === 'CLIPRO'
        ? formSelectedType
        : config.initialCustomerType;

    const typeChanged = config.effectiveCustomerType !== effectiveType;
    config.effectiveCustomerType = effectiveType;

    // 1. Mise à jour des secteurs d'activité & store éventuel
    customerTypeSubject$.next(effectiveType);
    if (typeChanged) {
      onCustomerTypeChange?.(effectiveType);
    }

    // 2. Visibilité & validation de profession
    const separationAllowsProfession = !config.showSeparation || separation === false;
    config.showProfessionList =
      !config.isMRE &&
      effectiveType === 'CLIPRO' &&
      separationAllowsProfession;

    this.toggleRequiredValidator(
      config.employer.get('profession'),
      config.showProfessionList,
      true
    );

    // 3. Visibilité & validation de contractType
    config.showContractType =
      effectiveType !== 'CLIPRO' &&
      rawMarket !== 'MCH/09PRO' &&
      dossierCodeStatus !== Status.ADDITIONAL_AGENCY_INFORMATION_VALIDATION;

    this.toggleRequiredValidator(
      config.employer.get('contractType'),
      config.showContractType,
      true
    );
  }

  private computeHasNonSegment(
    market: string,
    marketItem: string,
    segmentClient: string | undefined,
    isMRE: boolean
  ): boolean {
    const hasBothSegments =
      !!segmentClient && segmentClient.includes('CLIPRI') && segmentClient.includes('CLIPRO');

    return (
      (isMRE && market === '1') ||
      ((market === '9' || marketItem === '09PRI' || marketItem === '09PRO') && !hasBothSegments)
    );
  }

  private resolveInitialCustomerType(
    market: string,
    marketItem: string,
    segmentClient: string | undefined,
    isMRE: boolean
  ): CustomerType {
    if (isMRE && market === '1') {
      return '';
    }

    switch (marketItem) {
      case '01':
      case '09PRI':
        return 'CLIPRI';
      case '09':
        if (segmentClient?.includes('CLIPRI')) return 'CLIPRI';
        if (segmentClient?.includes('CLIPRO')) return 'CLIPRO';
        return '';
      case '09PRO':
      default:
        return 'CLIPRO';
    }
  }

  private resolveActivitySectors(
    type: CustomerType,
    allActivitiesSectors$: Observable<ActivitySector[]>
  ): Observable<CodeLabel[]> {
    if (type !== 'CLIPRI' && type !== 'CLIPRO') {
      return of([]);
    }
    const sectorEnum = type === 'CLIPRI' ? ActivitySectorType.CLIPRI : ActivitySectorType.CLIPRO;
    const filtered$ = allActivitiesSectors$.pipe(
      map((sectors) => sectors.filter((s) => s.type === ActivitySectorType[sectorEnum]))
    );
    return this.refService.mapToCodeDesignation(filtered$);
  }

  private syncCustomerTypeValidator(config: CustomerFormConfig): void {
    const control = config.employer.get('cutomerType');
    if (!control) return;

    if (config.customerHasNonSegment) {
      control.setValidators([Validators.required]);
    } else {
      control.clearValidators();
    }
    control.updateValueAndValidity({ emitEvent: false });
  }

  private toggleRequiredValidator(
    control: FormGroup['controls'][string] | null,
    isRequired: boolean,
    resetWhenHidden: boolean
  ): void {
    if (!control) return;

    if (isRequired) {
      control.setValidators([Validators.required]);
    } else {
      control.clearValidators();
      if (resetWhenHidden && control.value !== null) {
        control.reset(null, { emitEvent: false });
      }
    }
    control.updateValueAndValidity({ emitEvent: false });
  }
}





#####################

// ... imports existants ...
import {
  CustomerFormConfig,
  CustomerFormConfigService,
} from '@loan-dossier/services/customer-form-config.service';

@Component({
  selector: 'app-initiation-stepper',
  templateUrl: './initiation-stepper.component.html',
  styleUrls: ['./initiation-stepper.component.scss'],
})
export class InitiationStepperComponent extends BaseComponent implements OnInit, AfterViewInit, OnDestroy {
  dossierData!: DossierData;
  formGroup!: FormGroup;
  propertyData!: FormGroup;
  customerDataFormGroup!: FormGroup;
  propertyDataNotaryFormGroup!: FormGroup;

  isProspect = false;
  cities$?: Observable<RefCity[]>;
  activitiesSectors$!: Observable<ActivitySector[]>;
  delayTypes$?: Observable<DelayType[]>;

  addGuarantorEnabled = false;
  savedGuarantors: Guarantor[] = [];
  stepsVisited: boolean[] = [true, ...new Array(6).fill(false)];
  patchedForm = false;

  dossierSavedSubject = new Subject<boolean>();
  dossierSaved$: Observable<boolean> = this.dossierSavedSubject.asObservable();

  cityFilterControl = new FormControl();
  sectorActivityFilterControl = new FormControl();
  accountFilterControl = new FormControl('');
  filteredCities$?: Observable<RefCity[]>;
  filteredActivitiesSectors$?: Observable<ActivitySector[]>;

  accord?: string;
  prospect?: boolean;
  isPpoPpcFamily = false;
  jointInsuranceFormsValid = false;
  isJointAccount = false;

  customerConfig!: CustomerFormConfig;
  jointCustomerConfigs = new Map<string, CustomerFormConfig>();

  private readonly destroy$ = new Subject<void>();

  @Output() goToloanHistoryStep = new EventEmitter<any>();
  @Output() validation = new EventEmitter<any>();
  @ViewChild('principalStepper') principalStepper!: CdkStepper;
  @ViewChild('jointCustomerStepper') jointCustomerStepper!: CdkStepper;

  constructor(
    public dossierStore: DossierDataStoreService,
    public dossierDataService: DossierDataService,
    public refService: ReferentialService,
    public selectService: SelectSearchService,
    public dialogMessageService: DialogMessageService,
    private readonly customerConfigService: CustomerFormConfigService,
    injector: Injector
  ) {
    super(injector);
    this.activitiesSectors$ = this.refService.getAllActivitiesSectors();
    this.cities$ = this.refService.getCities();
    this.delayTypes$ = this.refService.mapToCodeDesignation(this.refService.getAllDelayTypes());
    this.refService.getAllProfessions();
  }

  ngOnInit(): void {
    this.buildInitiationForm();
    this.listenExternalTypeClientReset();

    this.dossierStore.dossierData$.pipe(take(1)).subscribe((dossierData) => {
      if (dossierData.uuid) {
        this.stepsVisited = new Array(7).fill(true);
      }

      const productCode = dossierData?.product?.code;
      this.isPpoPpcFamily = [
        Products.PPO,
        Products.PPC,
        Products.PPO_PPR,
        Products.YASSIR,
        Products.YASSIR_PPR,
      ].includes(productCode as Products);

      this.refService.getAllPropertyTypes();

      this.dossierData = dossierData;
      this.patchedForm = true;
      this.isJointAccount = !!dossierData.customerData?.isJointAccount;

      // 1. Config du client principal (nominal)
      this.customerConfig = this.customerConfigService.buildConfig({
        customerData: dossierData.customerData!,
        employerForm: this.employerFormGroup as FormGroup,
        allActivitiesSectors$: this.activitiesSectors$,
        dossierCodeStatus: dossierData.codeStatus,
        destroy$: this.destroy$,
        onCustomerTypeChange: (type) => this.dossierStore.updateTypeClient(type),
      });

      // Synchronisation initiale du store avec le type déduit
      this.dossierStore.updateTypeClient(this.customerConfig.effectiveCustomerType);

      // 2. Config des co-titulaires (joint accounts)
      this.initializeJointCustomers(dossierData);

      this.updatePropertyData(dossierData, {});
    });

    this.filteredActivitiesSectors$ = this.selectService.filterOptions(
      this.activitiesSectors$,
      this.sectorActivityFilterControl,
      'designation'
    );
    this.filteredCities$ = this.selectService.filterOptions(
      this.cities$ ?? of([]),
      this.cityFilterControl,
      'designation'
    );

    this.setupAutoSave();
    this.updateNotaryValidations();
    this.listenLoanObjectChanges();
  }

  ngAfterViewInit(): void {
    if (!this.patchedForm) return;

    const dossier = this.dossierStore.get();
    const isImtilak = [Products.IMTILAK.toString(), Products.IMTILAK_PPR.toString()].includes(
      dossier.product?.code!
    );
    const isMultipleRepurchase = [
      Products.YASSIR.toString(),
      Products.YASSIR_PPR.toString(),
      Products.PPO.toString(),
      Products.PPC.toString(),
      Products.PPO_PPR.toString(),
    ].includes(dossier.product?.code!);

    const mechanisms = dossier.loanData?.mechanisms ?? [];
    const repurchaseTypes = dossier.loanData?.repurchaseTypes ?? [];
    const formattedRepurchaseTypes = isMultipleRepurchase
      ? repurchaseTypes
      : repurchaseTypes.length > 0
        ? repurchaseTypes[0]
        : null;

    // patchValue déclenche automatiquement valueChanges sur employer -> customerConfig se met à jour seul
    this.formGroup.patchValue({
      ...dossier,
      loanData: {
        ...dossier.loanData,
        mechanisms: isImtilak && mechanisms.length > 0 ? mechanisms[0] : mechanisms,
        repurchaseTypes: formattedRepurchaseTypes,
      },
      personalInfo: dossier.customerData?.personalInfo,
    });

    this.customerDataFormGroup?.updateValueAndValidity();
    this.propertyDataNotaryFormGroup?.updateValueAndValidity();
    this.employerFormGroup?.updateValueAndValidity();
    this.prospectFormGroup?.updateValueAndValidity();
    this.changeDetectorRef.detectChanges();
  }

  private initializeJointCustomers(dossierData: DossierData): void {
    if (!this.isJointAccount) return;

    this.employerFormGroup.disable({ emitEvent: false });
    this.financialDataFormGroup.disable({ emitEvent: false });
    this.customerDataFormGroup.addControl('jointsAccountsCustomerData', this.jointCustomersFormArray);
    this.jointCustomersFormArray.clear();
    this.jointCustomerConfigs.clear();

    (dossierData.jointsAccountsCustomerData ?? []).forEach((client: CustomerData) => {
      const initialType = client.personalInfo?.market?.includes('PRI') ? 'CLIPRI' : 'CLIPRO';
      const customerGroup = this.createJointCustomerGroup(client, initialType);
      this.jointCustomersFormArray.push(customerGroup);

      const config = this.customerConfigService.buildConfig({
        customerData: client,
        employerForm: customerGroup.get('employer') as FormGroup,
        allActivitiesSectors$: this.activitiesSectors$,
        dossierCodeStatus: dossierData.codeStatus,
        destroy$: this.destroy$,
      });

      this.jointCustomerConfigs.set(client.customerCode!, config);
    });
  }

  private listenExternalTypeClientReset(): void {
    this.dossierStore.typeClient$
      .pipe(takeUntil(this.destroy$))
      .subscribe((type) => {
        if (type === '' || type === null) {
          this.employerCutomerTypeControl?.reset(null, { emitEvent: false });
        }
      });
  }

  private listenLoanObjectChanges(): void {
    if (!this.isPpoPpcFamily) return;

    this.formGroup
      .get('loanData.loanObject')
      ?.valueChanges.pipe(takeUntil(this.destroy$))
      .subscribe((value) => {
        const shouldRequire = ['AQS_BSN_COML', 'AQS_BSN_COML_RCH'].includes(value?.code);
        if (shouldRequire) {
          this.restoreBeneficiaryValidators();
          this.restorePropertyDataValidators();
        } else {
          this.clearBeneficiaryValidators();
          this.clearPropertyDataValidators();
        }
      });
  }

  private setupAutoSave(): void {
    this.dossierStore.dossierData$
      .pipe(skip(1), debounceTime(0), takeUntil(this.destroy$))
      .subscribe((dossierData) => {
        this.dossierData = dossierData;
        if (dossierData.changeToSave) {
          this.onSave(convertFormValuesToDossierData(this.formGroupRawValue, dossierData));
        }
      });
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  // ... Garde tes autres méthodes (nextStep, previousStep, update, onSave, postSave, buildInitiationForm, etc.) inchangées ...

  // ------------ Getters rétro-compatibles avec le template HTML -----------------
  get activitySector$(): Observable<CodeLabel[]> | undefined {
    return this.customerConfig?.activitySector$;
  }
  get customerHasNonSegement(): boolean {
    return this.customerConfig?.customerHasNonSegment ?? false;
  }
  get showProfessionList(): boolean {
    return this.customerConfig?.showProfessionList ?? false;
  }
  get showContractType(): boolean {
    return this.customerConfig?.showContractType ?? false;
  }
  get isClientMRE(): boolean {
    return this.customerConfig?.isMRE ?? false;
  }
  get segmentClient(): string | undefined {
    return this.customerConfig?.segmentClient;
  }



get activeCustomerConfig(): CustomerFormConfig | undefined {
  if (!this.isJointAccount) {
    return this.customerConfig;
  }

  // Fallback à 0 avant ngAfterViewInit (tant que @ViewChild jointCustomerStepper n'est pas initialisé)
  const activeIndex = this.jointCustomerStepper?.selectedIndex ?? 0;
  const activeGroup = this.jointCustomersFormArray?.at(activeIndex);
  const customerCode = activeGroup?.get('customerData')?.value?.customerCode;

  return customerCode ? this.jointCustomerConfigs.get(customerCode) : undefined;
}

// ------------ Getters unifiés (Nominal + Joint actif) -----------------
get activitySector$(): Observable<CodeLabel[]> | undefined {
  return this.activeCustomerConfig?.activitySector$;
}
get customerHasNonSegement(): boolean {
  return this.activeCustomerConfig?.customerHasNonSegment ?? false;
}
get showProfessionList(): boolean {
  return this.activeCustomerConfig?.showProfessionList ?? false;
}
get showContractType(): boolean {
  return this.activeCustomerConfig?.showContractType ?? false;
}
get isClientMRE(): boolean {
  return this.activeCustomerConfig?.isMRE ?? false;
}
get segmentClient(): string | undefined {
  return this.activeCustomerConfig?.segmentClient;
}




nextJointCustomer = () => {
  const activeConfig = this.activeCustomerConfig;
  const cutomerTypeCtrl = activeConfig?.employer.get('cutomerType');

  if (!activeConfig?.customerHasNonSegment || cutomerTypeCtrl?.valid) {
    this.update();
    this.jointCustomerStepper?.next();
  }
};

}
