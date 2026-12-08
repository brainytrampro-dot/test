import { CdkStepper } from '@angular/cdk/stepper';
import { AfterViewInit, Component, EventEmitter, Injector, OnDestroy, OnInit, Output, ViewChild } from '@angular/core';
import {
  AbstractControl,
  FormArray,
  FormControl,
  FormGroup,
  Validators,
  ValidatorFn,
  ValidationErrors
} from '@angular/forms';
import {
  ActivitySector,
  ActivitySectorType,
  CodeLabel,
  CustomerData,
  DelayType,
  DossierData,
  Products, PropertyData,
  PropertyType,
  RefCity,
  WarrantyType,
} from '@core/models';
import { Observable, Subject, Subscription, of } from 'rxjs';
import { debounceTime, map, skip, take, takeUntil } from 'rxjs/operators';
import { BaseComponent } from '@shared/components';
import { Guarantor } from '@core/models/guarantor';
import { DossierDataService, DossierDataStoreService, ReferentialService } from '@core/services';
import { SelectSearchService } from '@loan-dossier/services/select.service';
import { ObjectUtils } from '@core/util';
import { DialogMessageService, NumberValidators } from '@octroi-credit-common';
import { AccordType } from '@core/models/Accord';
import { convertFormValuesToDossierData } from '@loan-dossier/mapper/dossier-data-mapper';
import { RefCustomerProfession } from '@core/models/RefCustomerProfession';
import { Status } from '@loan-dossier/constants';
import { DossierValidators } from '@loan-dossier/config/dossier-validators';

interface CustomerFormConfig {
  customerData: CustomerData;
  employer: FormGroup;

  market: string;
  marketItem?: string;
  professionFilterControl: FormControl;

  segementClient?: string;
  segmentClient?: string;

  isMRE: boolean;
  isClientMRE: boolean;
  customerType: string;

  filteredProfessions$: Observable<RefCustomerProfession[]>;

  customerHasNonSegement: boolean;
  showProfessionList: boolean;
  showSeparation: boolean;
}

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
  isProspect: boolean = false;
  activitySector$?: Observable<CodeLabel[]>;
  cities$?: Observable<RefCity[]>;
  activitiesSectors$!: Observable<ActivitySector[]>;
  addGuarantorEnabled: boolean = false;
  savedGuarantors: Guarantor[] = [];
  stepsVisited: boolean[] = [true, ...new Array(6).fill(false)];
  patchedForm: boolean = false;
  dossierSavedSubject: Subject<boolean> = new Subject();
  dossierSaved$: Observable<Boolean> = this.dossierSavedSubject.asObservable();
  dossierStoreSubscription!: Subscription;
  delayTypes$?: Observable<DelayType[]>;
  customerHasNonSegement: boolean = false;
  showContractType: boolean = false;
  cityFilterControl = new FormControl();
  sectorActivityFilterControl = new FormControl();
  accord: string | undefined;
  filteredCities$?: Observable<RefCity[]>;
  filteredActivitiesSectors$?: Observable<ActivitySector[]>;

  showProfessionList: boolean = false;
  isClientMRE: boolean = false;
  segmentClient!: string;
  prospect: boolean | undefined;
  accountFilterControl = new FormControl('');
  isPpoPpcFamily: boolean = false;
  jointInsuranceFormsValid: boolean = false;
  isJointAccount: boolean = false;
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
    injector: Injector
  ) {
    super(injector);
    this.activitiesSectors$ = this.refService.getAllActivitiesSectors();
    this.cities$ = this.refService.getCities();
    this.delayTypes$ = this.refService.mapToCodeDesignation(this.refService.getAllDelayTypes());
    this.refService.getAllProfessions();
  }

  nextJointCustomer = () => {
    this.update();
    this.jointCustomerStepper?.next();
  };

  previousJointCustomer = () => {
    this.jointCustomerStepper?.previous();
  };
  //TODO: [Urgent] To be refactored and split it to small methods and keep it simple and clean
  ngOnInit(): void {
    this.buildInitiationForm();
    this.listenTypeClientChanges();
    this.dossierStore.dossierData$.pipe(take(1)).subscribe(dossierData => {
      if (dossierData.uuid) { this.stepsVisited = new Array(7).fill(true); }
      const productCode = dossierData?.product?.code;
      this.isPpoPpcFamily = [Products.PPO, Products.PPC, Products.PPO_PPR, Products.YASSIR, Products.YASSIR_PPR].includes(productCode as Products);
      this.refService.getAllPropertyTypes();

      const market = dossierData.customerData?.personalInfo?.market?.slice(-1);
      const segementClient = dossierData.customerData?.personalInfo?.segment;
      const isMRE = dossierData.customerData?.personalInfo?.residenceCountry !== "MAROC";
      const marketitem = dossierData.customerData?.personalInfo?.market?.split('/')[1] ?? "";
      
      this.customerConfig = this.createCustomerConfig(dossierData.customerData!, this.formGroup.get('employer') as FormGroup);
      this.isJointAccount = !!dossierData.customerData?.isJointAccount;
      this.showContractType = dossierData.codeStatus !== Status.ADDITIONAL_AGENCY_INFORMATION_VALIDATION;
      this.patchedForm = true;
      this.dossierData = dossierData;
      this.customerHasNonSegement = this.customerConfig.customerHasNonSegement;
    

      switch (marketitem) {
        case '01': {
          this.activitySector$ = this.refService.mapToCodeDesignation(this.filterByType(ActivitySectorType.CLIPRI));
          this.dossierStore.updateTypeClient("CLIPRI");
          break;
        }
        case '09': {
          if (this.customerHasNonSegement) this.dossierStore.updateTypeClient('');
          if (segementClient?.includes('CLIPRI')) {
            this.activitySector$ = this.refService.mapToCodeDesignation(this.filterByType(ActivitySectorType.CLIPRI));
            this.dossierStore.updateTypeClient("CLIPRI");
          } else if (segementClient?.includes('CLIPRO')) {
            this.activitySector$ = this.refService.mapToCodeDesignation(this.filterByType(ActivitySectorType.CLIPRO));
            this.dossierStore.updateTypeClient("CLIPRO");
          }
          break;
        }
        case '09PRI': {
          this.activitySector$ = this.refService.mapToCodeDesignation(this.filterByType(ActivitySectorType.CLIPRI));
          break;
        }
        case '09PRO': {
          this.activitySector$ = this.refService.mapToCodeDesignation(this.filterByType(ActivitySectorType.CLIPRO));
          break;
        }
        default: {
          this.activitySector$ = this.refService.mapToCodeDesignation(this.filterByType(ActivitySectorType.CLIPRO));
          this.dossierStore.updateTypeClient("CLIPRO");
          break;
        }
      }

      if (isMRE && market === '1') { this.dossierStore.updateTypeClient(''); }
  
      this.updatePropertyData(dossierData, {});
      this.initializeJointCustomers(dossierData);
    });

    if (this.customerHasNonSegement) {
      this.employerCutomerTypeControl?.addValidators([Validators.required]);
      this.employerCutomerTypeControl?.valueChanges.subscribe(value => {
        if (value?.includes('CLIPRI')) {
          this.activitySector$ = this.refService.mapToCodeDesignation(this.filterByType(ActivitySectorType.CLIPRI));
          this.dossierStore.updateTypeClient("CLIPRI");
          this.showProfessionList = false;
        } else if (value?.includes('CLIPRO')) {
          this.activitySector$ = this.refService.mapToCodeDesignation(this.filterByType(ActivitySectorType.CLIPRO));
          this.dossierStore.updateTypeClient("CLIPRO");
          if (this.isClientMRE == false && !this.separation) {
            this.showProfessionList = true;
          }
        }
      });
    } else {
      this.employerCutomerTypeControl?.clearValidators();
      this.employerCutomerTypeControl?.updateValueAndValidity({ emitEvent: false });
    }

    if(this.showContractType) {
      this.contractTypeControl.addValidators([Validators.required]);
    }

    this.dossierStore.typeClient$.subscribe(value => {
      this.showContractType = value !== 'CLIPRO'
        && !["MCH/09PRO"].includes(this.dossierData.customerData?.personalInfo?.market!)
        && this.dossierData.codeStatus !== Status.ADDITIONAL_AGENCY_INFORMATION_VALIDATION;
      if (!this.showContractType) {
        this.contractTypeControl.removeValidators([Validators.required]);
        this.contractTypeControl.reset();
      }
    });

    this.filteredActivitiesSectors$ = this.selectService.filterOptions(this.activitiesSectors$, this.sectorActivityFilterControl, 'designation');
    this.filteredCities$ = this.selectService.filterOptions(this.cities$ ?? of([]), this.cityFilterControl, 'designation');
    this.setupAutoSave();
    this.updateNotaryValidations();
    this.listenLoanObjectChanges();
  }

    ngAfterViewInit(): void {
    if (this.patchedForm) {
      const dossier = this.dossierStore.get();
      const isImtilak = [Products.IMTILAK.toString(), Products.IMTILAK_PPR.toString()].includes(dossier.product?.code!);
      const isMultipleRepurchase = [Products.YASSIR.toString(), Products.YASSIR_PPR.toString(), Products.PPO.toString(), Products.PPC.toString(), Products.PPO_PPR.toString()].includes(dossier.product?.code!);
      const mechanisms = dossier.loanData?.mechanisms ?? [];
      const repurchaseTypes = dossier.loanData?.repurchaseTypes ?? [];
      const formattedRepurchaseTypes = isMultipleRepurchase ? repurchaseTypes : (repurchaseTypes.length > 0 ? repurchaseTypes[0] : null);

      const loanData = {
        ...dossier.loanData,
        mechanisms: (isImtilak && mechanisms.length > 0) ? mechanisms[0] : mechanisms,
        repurchaseTypes: formattedRepurchaseTypes
      };

      this.formGroup.patchValue({
        ...dossier,
        loanData,
        personalInfo: dossier.customerData?.personalInfo,
      });
      

      this.customerDataFormGroup?.updateValueAndValidity();
      this.propertyDataNotaryFormGroup?.updateValueAndValidity();
      this.employerFormGroup?.updateValueAndValidity();
      this.prospectFormGroup?.updateValueAndValidity();
      this.changeDetectorRef.detectChanges();
    }

    this.getControlValueChanges(this.separationFormControl).subscribe(value => {
      if (value === false && this.isClientMRE === false && (this.employerCutomerTypeControl?.value == 'CLIPRO' || this.segmentClient?.includes('CLIPRO'))) {
        this.professionFormControl.addValidators(Validators.required);
        this.showProfessionList = true;
      }
      if (value === true) {
        this.professionFormControl.removeValidators(Validators.required);
        this.professionFormControl.reset();
      }
    });
  }

  private initializeJointCustomers(dossierData: DossierData): void {
    if (!this.isJointAccount) return;
    this.employerFormGroup.disable({ emitEvent: false });
    this.financialDataFormGroup.disable({ emitEvent: false });
    this.customerDataFormGroup.addControl('jointsAccountsCustomerData', this.jointCustomersFormArray);
    this.jointCustomersFormArray.clear();
    const allClients = [
      ...(dossierData.jointsAccountsCustomerData ?? []),
    ];
    allClients.forEach((client: CustomerData) => {
      const customerGroup = this.createJointCustomerGroup(client,this.getCustomerType(client));
      this.jointCustomersFormArray.push(customerGroup);
      const config = this.createCustomerConfig(client, customerGroup.get('employer') as FormGroup);
      this.jointCustomerConfigs.set(client.customerCode!, config);
    });   
  }

  private getCustomerType(client: CustomerData): string {
    return client.personalInfo?.market?.includes('PRI') ? 'CLIPRI' : 'CLIPRO';
  }

  createCustomerConfig(customerData: CustomerData, employer: FormGroup): any {
    const market = customerData?.personalInfo?.market?.slice(-1) ?? "";
    const segementClient = customerData?.personalInfo?.segment;
    const isMRE = customerData?.personalInfo?.residenceCountry !== "MAROC";
    const marketItem = customerData?.personalInfo?.market?.split('/')[1];
    const professionFilterControl = new FormControl();
    const professions$ = this.refService.getAllCustomerProfessions(this.getCustomerType(customerData));

    const configs =  {
      customerData,
      employer,
      market,
      marketItem,
      professionFilterControl,
      segementClient,
      isMRE,
      filteredProfessions$    : this.selectService.filterOptions(professions$ ?? of([]), professionFilterControl, 'designation'),
      customerType            : this.getCustomerType(customerData),
      isClientMRE             : isMRE,
      segmentClient           : segementClient,
      customerHasNonSegement  : (isMRE && market === '1') || ((market === '9' || marketItem === '09PRI' || marketItem === '09PRO') && (!segementClient || !(segementClient?.includes("CLIPRI") && segementClient?.includes("CLIPRO")))),
      showProfessionList      : (segementClient?.includes('CLIPRO') || ['02', '03', '09PRO'].includes(marketItem!)) && isMRE === false,
      showSeparation          : ['03', '02'].includes(marketItem!) 
    };

    this.configureCustomerValidators(configs);
    return configs;
  }

  private configureCustomerValidators(config: CustomerFormConfig): void {
    const typeControl = config.employer.get('cutomerType');
    const separationControl = config.employer.get('separation');

    typeControl?.valueChanges
      .pipe(takeUntil(this.destroy$))
      .subscribe(() => this.updateProfessionVisibility(config));

    separationControl?.valueChanges
      .pipe(takeUntil(this.destroy$))
      .subscribe(() => this.updateProfessionVisibility(config));

    this.updateProfessionVisibility(config);
  }

  private updateProfessionVisibility(config: CustomerFormConfig): void {
    const customerType = config.employer.get('cutomerType')?.value as string | null;
    const separation   = config.employer.get('separation')?.value as boolean | null;

    const isProfessional =
      customerType === 'CLIPRI'
        ? false
        : customerType === 'CLIPRO'
          ? true
          : !!config.segmentClient?.includes('CLIPRO')
            || ['02', '03', '09PRO'].includes(config.marketItem ?? '');

    const separationAllowsProfession = !config.showSeparation || separation === false;

    config.showProfessionList =
      !config.isMRE &&
      isProfessional &&
      separationAllowsProfession;
  }

  private listenLoanObjectChanges(): void {
    if (!this.isPpoPpcFamily) return;
    const loanObjectCtrl = this.formGroup.get('loanData.loanObject');

    loanObjectCtrl?.valueChanges.subscribe(value => {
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

  private setupAutoSave() {
    this.dossierStoreSubscription = this.dossierStore.dossierData$.pipe(skip(1), debounceTime(0)).subscribe(dossierData => {
      this.dossierData = dossierData;
      if (dossierData.changeToSave) {
        this.onSave(convertFormValuesToDossierData(this.formGroupRawValue, dossierData));
      }
    });
  }

  nextStep = () => {
    if (!this.customerHasNonSegement || (this.customerHasNonSegement && this.employerCutomerTypeControl?.valid)) {
      this.principalStepper.next();
    }
  };

  previousStep = () => {
    this.principalStepper.previous();
  };

  doneCustomerStep = () => {
    this.update();
    this.nextStep();
  };

  update = () => {
    if (!this.customerHasNonSegement || (this.customerHasNonSegement && this.employerCutomerTypeControl?.valid)) {
      const dossier = this.dossierStore.get();
      const market = this.computeMarketFromCustomerType(dossier);
      this.dossierStore.update({
        ...dossier,
        ...this.formGroupRawValue,
        customerData: {
          ...(dossier.customerData || {}),
          personalInfo: {
            ...(dossier.customerData?.personalInfo || {}),
            ...(this.personalInfoFormGroup instanceof FormGroup ? this.personalInfoFormGroup.getRawValue() : {}),
            market
          }
        },
        warranties: dossier.warranties,
      });
    }
  };

  private computeMarketFromCustomerType(dossier: DossierData): string {
    const currentMarket = dossier.customerData?.personalInfo?.market || '';
    const [prefix = 'MCH', suffix = ''] = currentMarket.split('/');
    const cutomerType = this.employerCutomerTypeControl?.value;
    const isMarket09 = suffix.startsWith('09');

    return isMarket09
      ? (cutomerType === 'CLIPRI'
        ? `${prefix}/09PRI`
        : cutomerType === 'CLIPRO'
          ? `${prefix}/09PRO`
          : currentMarket)
      : currentMarket;
  }

  private listenTypeClientChanges(): void {
    this.dossierStore.typeClient$
      .subscribe(data => {
        if (data === '' || data === null) {
          this.clearCustomerType();
        }
      });
  }

  statmentValidation = () => {
    const isExternDebtsRetrieved = this.dossierStore.get()?.loanData?.isExternDebtsRetrieved;
    if (!isExternDebtsRetrieved && !this.isProspect) {
      this.dialogMessageService.info({
        messageKey: 'loan.extern.dialog.demande.message',
        headerKey: 'loan.extern.dialog.demande.header',
        closeLabel: 'loan.extern.dialog.demande.close.label',
        afterCloseCallback: () => this.goToloanHistoryStep.emit(true),
      });
    } else {
      this.validation.emit(true);
    }
  };

  isStepCompleted(formGroup: AbstractControl, stepIndex: number) {
    return this.stepsVisited[stepIndex] && formGroup?.valid;
  }

  isStepHasError(formGroup: AbstractControl, stepIndex: number) {
    return this.stepsVisited[stepIndex] && formGroup?.invalid;
  }

  onJointInsuranceValidityChange(isValid: boolean): void {
    this.jointInsuranceFormsValid = isValid;
  }

  isInsuranceStepValid(): boolean {
    const hasJointCustomers = (this.dossierStore.get()?.jointsAccountsCustomerData ?? [])
      .some(customer => !!customer?.customerCode);
    return hasJointCustomers ? this.jointInsuranceFormsValid : !!this.insuranceDataFormGroup?.valid;
  }

  isInsuranceStepCompleted(): boolean {
    return !!this.stepsVisited[5] && this.isInsuranceStepValid();
  }

  isInsuranceStepHasError(): boolean {
    return !!this.stepsVisited[5] && !this.isInsuranceStepValid();
  }

  onSave(dossierPayload: DossierData) {
    const errors: any[] = [];
    this.calculateFormValidationErrors(this.formGroup, errors);
    if (!errors.find(error => error.errorName != 'required')) {
      this.dossierDataService.save(dossierPayload)
        .subscribe({
          next: savedDossier => this.postSave(dossierPayload, savedDossier),
          complete: () => {
            this.dossierSavedSubject.next(true);
            this.showSuccessMessage({ bodyKey: "loan.save.success.message" });
            this.changeDetectorRef.detectChanges();
          }
        });
    } else {
      const errorMessage = errors
        .filter(({ errorName }) => errorName !== 'required')
        .map(({ controlName }) => controlName)
        .join('\n');

      this.showErrorMessage({ bodyKey: errorMessage });
    }
  }

  updatePropertyData(dossierPayload: any, savedDossier: any) {
    const propertyData = dossierPayload.propertyData;
    const newPropertyData: PropertyData = {
      ...propertyData,
      properties: savedDossier?.propertyData?.properties ?? propertyData?.properties,
      coFinancing: savedDossier?.propertyData?.coFinancing ?? propertyData?.coFinancing
    };

    this.dossierStore.update({ propertyData: newPropertyData }, false);
  }

  updateLoanData(dossierPayload: any, savedDossier: any) {
    let oldLoanData = dossierPayload.loanData;
    let newLoanData = {
      ...oldLoanData,
      debtRatio: savedDossier?.loanData?.debtRatio,
      isExternDebtsRetrieved: savedDossier?.loanData?.isExternDebtsRetrieved,
      isExternDebtsInfnRetrieved: savedDossier?.loanData?.isExternDebtsInfnRetrieved
    };
    this.dossierStore.update({ loanData: newLoanData }, false);
    this.loanDataFormGroup?.get('debtRatio')?.setValue(savedDossier?.loanData?.debtRatio);
    this.loanDataFormGroup?.get('isExternDebtsRetrieved')?.setValue(savedDossier?.loanData?.isExternDebtsRetrieved);
    this.loanDataFormGroup?.get('isExternDebtsInfnRetrieved')?.setValue(savedDossier?.loanData?.isExternDebtsInfnRetrieved);
  }

  postSave(dossierPayload: any, savedDossier: any) {
    this.updateLoanData(dossierPayload, savedDossier);
    this.updatePropertyData(dossierPayload, savedDossier);
    this.dossierStore.update({
      warranties: savedDossier.warranties,
      restrictions: savedDossier.restrictions,
      propertyData: savedDossier.propertyData,
      beneficiaries: savedDossier.beneficiaries,
      version: savedDossier.version,
    }, true, false);

    if (!dossierPayload.uuid) {
      let dossierData: any = {
        uuid: savedDossier.uuid,
        codeDossier: savedDossier.codeDossier,
        dossierUsers: savedDossier.dossierUsers,
        assignee: savedDossier.assignee,
        version: savedDossier.version
      };
      const customerData = {
        ...this.dossierStore.get()?.customerData,
        personalInfo: {
          ...this.dossierStore.get()?.customerData?.personalInfo,
          market: savedDossier?.customerData?.personalInfo.market
        },
        prospect: savedDossier?.customerData?.prospect,
        ...(savedDossier?.customerData?.balanceActivity
          && { balanceActivity: savedDossier.customerData.balanceActivity })
      } as CustomerData;
      dossierData = { ...dossierData, customerData };

      this.dossierStore.update(dossierData, true, false);
      if (dossierPayload?.employer?.cutomerType) {
        this.dossierStore.updateTypeClient(dossierPayload?.employer?.cutomerType);
      }
    }

    this.dossierData = { ...savedDossier };
  }

  compareObjects(o1: any, o2: any): boolean {
    return o1?.code === o2?.code;
  }

  onSelectionChange(event: any) {
    this.stepsVisited = this.stepsVisited.map(
      (visited, index) => visited || index <= event.selectedIndex
    );
    this.dossierStore.update({ ...this.formGroupRawValue, warranties: this.dossierStore.get()?.warranties });
  }

  validateProspectData() {
    return this.dossierStore.get()?.customerData?.personalInfo?.prospect;
  }

  isStepValid(formGroup: AbstractControl) {
    return !this.isFormHasFunctionalErrors(formGroup as FormGroup);
  }

  isControlHasFunctionalErrors(formGroup: AbstractControl) {
    return this.isFormHasFunctionalErrors(formGroup as FormGroup);
  }

  ngOnDestroy(): void {
    this.dossierStoreSubscription.unsubscribe();
  }

  getTomorrow(fromDate?: Date): Date {
    const baseDate = fromDate ? new Date(fromDate) : new Date();
    baseDate.setDate(baseDate.getDate() + 1);
    return baseDate;
  }

  private createJointCustomerGroup(client: CustomerData, cutomerType: string): FormGroup {
    return this.formBuilder.group({
      customerData: new FormControl(client),
      employer: this.formBuilder.group({
        activitySector: new FormControl(null, [Validators.required]),
        cutomerType: new FormControl(cutomerType),
        contractType: new FormControl(),
        isTitularized: new FormControl(false),
        name: new FormControl(null, [Validators.required]),
        address: new FormControl(null),
        separation: new FormControl(true, [Validators.required]),
        profession: new FormControl(),
        phone: new FormControl(null, [Validators.pattern('^(0[0-9]{9}|\\+?[1-9]\\d{1,14})$')]),
      }, { validators: [DossierValidators.titularizedValidator] }),
      financialData: this.formBuilder.group({
        income: new FormControl(null, [Validators.required]),
        spouseIncome: new FormControl(),
        otherIncome: new FormControl(),
        rentalIncome: new FormControl(),
        familyAllowance: new FormControl(),
        pension: new FormControl(),
        dividends: new FormControl(),
      }),
    });
  }

  private buildInitiationForm() {
    this.formGroup = this.formBuilder.group({
      jointsAccountsCustomerData: this.formBuilder.array([]),
      personalInfo: this.buildProspectFormGroup(),
      employer: this.formBuilder.group({
        activitySector: new FormControl(null, [Validators.required]),
        cutomerType: new FormControl(),
        contractType: new FormControl(),
        isTitularized: new FormControl(false),
        name: new FormControl(null, [Validators.required]),
        address: new FormControl(null),
        separation: new FormControl(true, [Validators.required]),
        profession: new FormControl(),
        phone: new FormControl(null, [Validators.pattern('^(0[0-9]{9}|\\+?[1-9]\\d{1,14})$')]),
      }, { validators: [DossierValidators.titularizedValidator] }),
      financialData: this.formBuilder.group({
        income: new FormControl(null, [Validators.required]),
        spouseIncome: new FormControl(),
        otherIncome: new FormControl(),
        rentalIncome: new FormControl(),
        familyAllowance: new FormControl(),
        pension: new FormControl(),
        dividends: new FormControl(),
      }),
      guarantors: this.formBuilder.array([]),
      warranties: this.formBuilder.array([], DossierValidators.minLengthArray(1)),
      restrictions: this.formBuilder.array([]),
      beneficiaries: this.formBuilder.array([], DossierValidators.minLengthArray(1)),
      propertyData: this.formBuilder.group({
        properties: this.formBuilder.array([], DossierValidators.minLengthArray(1)),
        coFinancing: new FormControl()
      }),
      notary: this.formBuilder.group({
        name: new FormControl(null, [Validators.required]),
        address: new FormControl(null, [Validators.required]),
        phone: new FormControl(null, [Validators.required, Validators.pattern('^(0[0-9]{9}|\\+?[1-9]\\d{1,14})$')]),
        email: new FormControl(null, [Validators.required, Validators.email])
      }),
      representatives: this.formBuilder.array([]),
      loanData: this.formBuilder.group({
        loanObject: [null, [Validators.required]],
      }),
      insuranceData: this.formBuilder.group({})
    });

    /** for regrouping employer & financialData only in front presentation**/
    this.customerDataFormGroup = this.formBuilder.group({});
    this.customerDataFormGroup.addControl('employer', this.formGroup.get('employer') as FormGroup);
    this.customerDataFormGroup.addControl('financialData', this.formGroup.get('financialData') as FormGroup);
    this.customerDataFormGroup.addControl('personalInfo', this.formGroup.get('personalInfo') as FormGroup);

    /** for regrouping notary & propertyData only in front presentation**/
    this.propertyDataNotaryFormGroup = this.formBuilder.group({});
    this.propertyDataNotaryFormGroup.addControl('notary', this.formGroup.get('notary') as FormGroup);
    this.propertyDataNotaryFormGroup.addControl('propertyData', this.formGroup.get('propertyData') as FormGroup);
    this.propertyData = this.formGroup.get('propertyData')! as FormGroup;
  }

  private fieldsClearingCondition(fileds: 'Notary' | 'Beneficiary' | 'propertyData'): boolean {
    const dossier = this.dossierStore.get();
    this.accord = dossier?.accord;
    this.isProspect = !!dossier?.customerData?.personalInfo?.prospect;
    const product = dossier.product?.code;

    const allowedCodesByField: Record<typeof fileds, string[]> = {
      Notary: [
        Products.MOULKIA.toString(),
        Products.PPI_VEFA.toString(),
        Products.YASSIR.toString(),
        Products.YASSIR_PPR.toString(),
        Products.PPO.toString(),
        Products.PPO_PPR.toString(),
        Products.PPC.toString(),
        Products.PPI_Engagement_Promoteur.toString()],
      propertyData: [
        Products.MOULKIA.toString(),
        Products.YASSIR.toString(),
        Products.YASSIR_PPR.toString(),
        Products.PPO.toString(),
        Products.PPO_PPR.toString(),
        Products.PPC.toString()],
      Beneficiary: [
        Products.YASSIR.toString(),
        Products.YASSIR_PPR.toString(),
        Products.PPO.toString(),
        Products.PPO_PPR.toString(),
        Products.PPC.toString()],
    };

    return (
      this.accord === AccordType.PRINCIPE ||
      this.isProspect ||
      allowedCodesByField[fileds].includes(product!)
    );
  }

  private updateNotaryValidations() {
    if (!this.notaryFormGroup || !this.propertyDataFormGroup) return;

    if (this.fieldsClearingCondition('Notary')) {
      this.clearNotaryFieldValidators();
    }

    if (this.fieldsClearingCondition('Beneficiary')) {
      this.clearBeneficiaryValidators();
    } else {
      this.restoreBeneficiaryValidators();
    }

    if (this.fieldsClearingCondition('propertyData')) {
      this.clearPropertyDataValidators();
    } else {
      this.restorePropertyDataValidators();
    }

    this.notaryMailFormControl.updateValueAndValidity();
    this.notaryPhoneFormControl.updateValueAndValidity();
    this.notaryFormGroup.get('name')?.updateValueAndValidity();
    this.notaryFormGroup.get('address')?.updateValueAndValidity();
    this.beneficiariesFormArray.updateValueAndValidity();
  }

  private clearBeneficiaryValidators(): void {
    this.beneficiariesFormArray.clearValidators();
    this.beneficiariesFormArray.updateValueAndValidity();
  }

  private restoreBeneficiaryValidators(): void {
    this.beneficiariesFormArray.setValidators([Validators.required, DossierValidators.minLengthArray(1)]);
    this.beneficiariesFormArray.updateValueAndValidity();
  }

  private clearPropertyDataValidators(): void {
    this.propertiesFormArray.clearValidators();
    this.propertiesFormArray.updateValueAndValidity();
  }

  private restorePropertyDataValidators(): void {
    this.propertiesFormArray.setValidators([Validators.required, DossierValidators.minLengthArray(1)]);
    this.propertiesFormArray.updateValueAndValidity();
  }

  private clearNotaryFieldValidators(): void {
    this.notaryMailFormControl.clearValidators();
    this.notaryPhoneFormControl.clearValidators();
    this.notaryMailFormControl.addValidators([Validators.email]);
    this.notaryPhoneFormControl.addValidators([Validators.pattern('^(0[0-9]{9}|\\+?[1-9]\\d{1,14})$')]);
    this.notaryFormGroup.get('name')?.clearValidators();
    this.notaryFormGroup.get('address')?.clearValidators();
  }

  private filterByType(type: ActivitySectorType): Observable<ActivitySector[]> {
    return this.activitiesSectors$.pipe(
      map((aSectors) =>
        aSectors.filter((as) => as.type == ActivitySectorType[type])
      )
    );
  }

  private buildProspectFormGroup(): FormGroup | undefined {
    const dossier = this.dossierStore.get();
    const isProspect = dossier.customerData?.personalInfo?.prospect;
    if (!isProspect) return;
    return this.formBuilder.group({
      lastName: new FormControl(null, [Validators.required]),
      firstName: new FormControl(null, [Validators.required]),
      lastProfession: new FormControl(null, [Validators.required]),
      legalStatus: new FormControl(null, [Validators.required]),
      maritalStatus: new FormControl(null, [Validators.required]),
      cardID: new FormControl(null, [Validators.required]),
      cardIDEmissionDate: new FormControl(null, [Validators.required]),
      cardIDExpirationDate: new FormControl(null, [Validators.required]),
      cardType: new FormControl(null, [Validators.required]),
      birthDate: new FormControl(null, [Validators.required, DossierValidators.ageValidator]),
      address1: new FormControl(null, [Validators.required]),
      phone: new FormControl(null, [Validators.required, Validators.pattern('^(0[0-9]{9}|\\+?[1-9]\\d{1,14})$')]),
      topFonctionnaire: new FormControl(false),
      sexe: new FormControl(null, [Validators.required]),
      pprFonctionnaire: new FormControl(),
      nationalityCountry: new FormControl(null, [Validators.required]),
      residenceCountry: new FormControl(null, [Validators.required])
    }, { validators: [DossierValidators.prospectValidator] });
  }

  maxDateFilter = (d: any): boolean => {
    if (!d) return false;
    const date = (d && typeof d.toDate === 'function') ? d.toDate() : new Date(d);
    date.setHours(0, 0, 0, 0);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return date < today;
  };

  clearCustomerType() {
    this.employerCutomerTypeControl.reset();
  }

  

  // ------------ Getters -----------------
  get formGroupRawValue(): any {                      return this.formGroup.getRawValue(); }
  get separation() {                                  return this.employerFormGroup?.get('separation')?.value; }

  get ProspectPhoneControl(): FormControl {           return this.personalInfoFormGroup?.get('phone') as FormControl; }
  get incomeControl(): AbstractControl {              return this.financialData?.get('income') as FormControl; }
  get employerPhoneControl(): AbstractControl {       return this.employerFormGroup.get('phone') as FormControl; }
  get employerCutomerTypeControl(): AbstractControl { return this.employerFormGroup?.get('cutomerType') as FormControl; }
  get contractTypeControl(): AbstractControl {        return this.employerFormGroup?.get('contractType') as FormControl; }
  get isTitularizedControl(): AbstractControl {       return this.employerFormGroup?.get('isTitularized') as FormControl; }
  get separationFormControl() {                       return this.employerFormGroup.get('separation') as FormControl; }
  get professionFormControl() {                       return this.employerFormGroup.get('profession') as FormControl; }
  get notaryMailFormControl(): FormControl {          return this.notaryFormGroup.get('email') as FormControl; }
  get notaryPhoneFormControl(): FormControl {         return this.notaryFormGroup.get('phone') as FormControl; }

  get financialData(): FormGroup {                    return this.formGroup.get('financialData') as FormGroup; }
  get propertyDataFormGroup(): FormGroup {            return this.formGroup.get('propertyData') as FormGroup; }
  get personalInfoFormGroup(): FormGroup | null {     return this.formGroup.get('personalInfo')! as FormGroup; }

  get loanDataFormGroup(): FormGroup {                return this.formGroup.get('loanData')! as FormGroup; }
  get insuranceDataFormGroup(): FormGroup {           return this.formGroup.get('insuranceData') as FormGroup; }
  get prospectFormGroup(): AbstractControl {          return this.formGroup.get('prospect')!; }
  get employerFormGroup(): AbstractControl {          return this.formGroup.get('employer')!; }
  get contratType() {                                 return this.contractTypeControl?.value; }
  get financialDataFormGroup(): AbstractControl {     return this.formGroup.get('financialData')!; }
  get notaryFormGroup(): AbstractControl {            return this.formGroup.get('notary')!; }
  get guarantorsFormArray(): FormArray {              return this.formGroup.controls['guarantors'] as FormArray; }
  get warrantiesFormArray(): FormArray {              return this.formGroup.controls['warranties'] as FormArray;}
  get beneficiariesFormArray(): FormArray {           return this.formGroup.controls['beneficiaries'] as FormArray;}
  get representativesFormArray(): FormArray {         return this.formGroup.controls['representatives'] as FormArray;}
  get propertiesFormArray(): FormArray {              return this.propertyDataFormGroup.controls['properties'] as FormArray;}
  get restrictionsFormArray(): FormArray {            return this.formGroup.controls['restrictions'] as FormArray;}
  get jointCustomersFormArray(): FormArray {          return this.formGroup.get('jointsAccountsCustomerData') as FormArray; }
  get customerStepControl(): AbstractControl {
    return this.isJointAccount
      ? this.jointCustomersFormArray
      : this.customerDataFormGroup;
  }
}
