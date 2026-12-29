
# Copyright (C) Microsoft Corporation. All rights reserved.
#
# Broker-mediated CIM/WMI proxy module for LPAC sandboxed diagnostics.
# Routes WMI queries to the host via JSON broker-message events.
#
# Broker relay I/O is performed by the Send-BrokerMessage function (registered
# in the ISS by CopilotRunspace.ps1). Its implementation calls a
# ScriptBlock injected from the outer FullLanguage scope, which retains
# FullLanguage permissions even when invoked from ConstrainedLanguage code.
# This bypasses ConstrainedLanguage restrictions on .NET method calls.
#
# TODO: Add unit tests for Send-BrokerQuery and ConvertTo-WqlFilter using
#       a mock pipe server.
# TODO: Investigate fuzzing the Send-BrokerQuery JSON protocol via the
#       mojom compiler or a dedicated fuzzer harness.

#region Internal Functions

$script:RequestCounter = 0
$script:MaxEventLogWildcardCandidateLogs = 16

function Send-BrokerQuery {
    <#
    .SYNOPSIS
        Sends a WMI query to the broker and returns results as PSObject[].
        JSON parsing runs in FullLanguage via Send-BrokerParsed to avoid
        ConstrainedLanguage restrictions on property access.
        IncludeMetadata returns the complete successful broker response.
    #>
    param(
        [Parameter(Mandatory)][string]$Namespace,
        [Parameter(Mandatory)][string]$Query,
        [string]$PSTypeNameHint = '',
        [switch]$IncludeMetadata
    )

    $script:RequestCounter++
    $requestId = [guid]::NewGuid().ToString()

    $request = @{
        type       = 'wmi_query'
        namespace  = $Namespace
        query      = $Query
        request_id = $requestId
    } | ConvertTo-Json -Compress

    if ($IncludeMetadata) {
        return (Send-BrokerParsed -JsonPayload $request -DataField 'response')
    }

    $results = @(Send-BrokerParsed -JsonPayload $request -DataField 'rows' |
        Where-Object { $null -ne $_ })
    if ($results.Count -eq 0) {
        return @()
    }

    if ($PSTypeNameHint) {
        foreach ($row in $results) {
            try { $row.PSObject.TypeNames.Insert(0, $PSTypeNameHint) } catch {}
        }
    }
    return $results
}

function ConvertTo-WqlStringContent {
    <#
    .SYNOPSIS
        Escapes a value for a single-quoted WQL string. WMI treats backslashes
        as escape characters, so they are doubled. Single quotes are doubled to
        match the broker's query validation.
    #>
    param([string]$Value)

    return ($Value -replace '\\', '\\') -replace "'", "''"
}

function ConvertTo-WqlFilter {
    <#
    .SYNOPSIS
        Converts cmdlet parameter hashtable to a WQL WHERE clause.
    .PARAMETER Filters
        Hashtable of property-name to value pairs.
    #>
    param([hashtable]$Filters)

    $clauses = @()
    foreach ($key in $Filters.Keys) {
        $val = $Filters[$key]
        if ($null -eq $val) { continue }
        if ($val -is [array]) {
            $arrayClauses = @()
            foreach ($item in $val) {
                if ($null -eq $item) { continue }
                if ($item -is [string]) {
                    $escaped = ConvertTo-WqlStringContent $item
                    $arrayClauses += "$key = '$escaped'"
                }
                elseif ($item -is [int] -or $item -is [long] -or $item -is [uint32] -or $item -is [uint16]) {
                    $arrayClauses += "$key = $item"
                }
            }
            if ($arrayClauses.Count -gt 0) {
                $clauses += '(' + ($arrayClauses -join ' OR ') + ')'
            }
        }
        elseif ($val -is [string]) {
            $escaped = ConvertTo-WqlStringContent $val
            $clauses += "$key = '$escaped'"
        }
        elseif ($val -is [int] -or $val -is [long] -or $val -is [uint32] -or $val -is [uint16]) {
            $clauses += "$key = $val"
        }
        elseif ($val -is [bool]) {
            $clauses += "$key = $($val.ToString().ToUpper())"
        }
    }

    if ($clauses.Count -eq 0) { return '' }
    return ' WHERE ' + ($clauses -join ' AND ')
}

function Test-WildcardPattern {
    <#
    .SYNOPSIS
        Returns $true if a name pattern contains wildcard characters. WQL can't
        express wildcards, so callers match these patterns client-side.
    #>
    param([string]$Pattern)

    return $Pattern -match '[*?\[]'
}

#endregion

#region PowerShell 7 Compatibility Shims

function Add-GetErrorExtendedTypeName {
    param(
        [Parameter(Mandatory)]$InputObject,
        [Parameter(Mandatory)][string]$TypeName
    )

    if ($ExecutionContext.SessionState.LanguageMode -eq 'ConstrainedLanguage') {
        return $InputObject
    }

    try {
        if ($InputObject.PSObject.TypeNames[0] -ne $TypeName) {
            $InputObject.PSObject.TypeNames.Insert(0, $TypeName)
        }
    } catch {}

    return $InputObject
}

function Get-Error {
    <#
    .SYNOPSIS
        PowerShell 5 compatible shim for the PowerShell 7 Get-Error cmdlet.
    #>
    [CmdletBinding(DefaultParameterSetName = 'Newest')]
    param(
        [Parameter(ParameterSetName = 'Newest')]
        [Alias('Last')]
        [ValidateRange(1, 2147483647)]
        [int]$Newest = 1,

        [Parameter(Position = 0, ValueFromPipeline, ParameterSetName = 'Error')]
        [ValidateNotNullOrEmpty()]
        [psobject]$InputObject
    )

    process {
        if ($PSCmdlet.ParameterSetName -ne 'Error') { return }

        $errorObject = $InputObject
        if ($null -ne $InputObject.PSObject -and
            $null -ne $InputObject.PSObject.BaseObject) {
            $errorObject = $InputObject.PSObject.BaseObject
        }

        if ($errorObject -is [System.Management.Automation.ErrorRecord] -or
            $errorObject -is [System.Exception]) {
            if ($errorObject -is [System.Management.Automation.ErrorRecord]) {
                Add-GetErrorExtendedTypeName `
                    -InputObject $errorObject `
                    -TypeName 'System.Management.Automation.ErrorRecord#PSExtendedError'
            } else {
                Add-GetErrorExtendedTypeName `
                    -InputObject $errorObject `
                    -TypeName 'System.Exception#PSExtendedError'
            }
        }
    }

    end {
        if ($PSCmdlet.ParameterSetName -ne 'Newest') { return }

        $count = 0
        foreach ($errorRecord in $global:Error) {
            if ($count -ge $Newest) { break }
            Add-GetErrorExtendedTypeName `
                -InputObject $errorRecord `
                -TypeName 'System.Management.Automation.ErrorRecord#PSExtendedError'
            $count++
        }
    }
}

#endregion
#region Track 1: Proxy Functions

function Get-CimInstance {
    <#
    .SYNOPSIS
        Broker-mediated proxy for Get-CimInstance. Routes WMI queries through
        the named pipe broker instead of DCOM (which is blocked in LPAC).
    .DESCRIPTION
        Win32_Process defaults to Name, ProcessId and ExecutablePath, not all
        WMI properties. Explicit subsets and literal Name/ProcessId equality
        filters are supported. An inaccessible process has a null path.
        A process path is diagnostic evidence, not a safety or signature verdict.
    #>
    [CmdletBinding(DefaultParameterSetName = 'ClassNameSet')]
    param(
        [Parameter(Position = 0, Mandatory, ParameterSetName = 'ClassNameSet')]
        [string]$ClassName,

        [Parameter(ParameterSetName = 'ClassNameSet')]
        [string]$Namespace = 'root/cimv2',

        [Parameter(ParameterSetName = 'ClassNameSet')]
        [string]$Filter,

        [Parameter(Mandatory, ParameterSetName = 'QuerySet')]
        [string]$Query,

        [Parameter(ParameterSetName = 'ClassNameSet')]
        [string[]]$Property,

        [Parameter(ParameterSetName = 'ClassNameSet')]
        [uint32]$MaxCount,

        [Parameter()]
        [string]$ComputerName  # Accepted but ignored (always local broker)
    )

    # Normalize namespace separators
    $ns = $Namespace -replace '/', '\'

    if ($PSCmdlet.ParameterSetName -eq 'QuerySet') {
        # Direct WQL query mode
        return Send-BrokerQuery -Namespace $ns -Query $Query
    }

    # Build WQL from parameters
    $selectCols = if ($Property) { $Property -join ', ' } else { '*' }
    if ($ClassName -eq 'Win32_Process') {
        # Process compatibility is restricted to identity and native image path.
        # A trailing Select-Object cannot narrow the broker request. The browser
        # independently validates explicit properties, filters and namespaces.
        $ClassName = 'Win32_Process'
        if (-not $Property) { $selectCols = 'Name, ProcessId, ExecutablePath' }
    }
    $wql = "SELECT $selectCols FROM $ClassName"

    if ($Filter) {
        $wql += " WHERE $Filter"
    }

    $results = Send-BrokerQuery -Namespace $ns -Query $wql `
        -PSTypeNameHint "Microsoft.Management.Infrastructure.CimInstance#$Namespace/$ClassName"

    if ($MaxCount -gt 0 -and $results.Count -gt $MaxCount) {
        return $results | Select-Object -First $MaxCount
    }
    return $results
}

function Get-WmiObject {
    <#
    .SYNOPSIS
        Broker-mediated proxy for Get-WmiObject (legacy WMI cmdlet).
    #>
    [CmdletBinding()]
    param(
        [Parameter(Position = 0, Mandatory)]
        [Alias('Class')]
        [string]$ClassName,

        [string]$Namespace = 'root\cimv2',

        [string]$Filter,

        [string]$Query,

        [string[]]$Property,

        [string]$ComputerName  # Accepted but ignored
    )

    if ($Query) {
        return Send-BrokerQuery -Namespace $Namespace -Query $Query
    }

    $selectCols = if ($Property) { $Property -join ', ' } else { '*' }
    $wql = "SELECT $selectCols FROM $ClassName"
    if ($Filter) { $wql += " WHERE $Filter" }

    return Send-BrokerQuery -Namespace $Namespace -Query $wql `
        -PSTypeNameHint "System.Management.ManagementObject#$Namespace\$ClassName"
}

function Get-ComputerInfo {
    <#
    .SYNOPSIS
        Broker-mediated replacement for Get-ComputerInfo.
        Queries multiple Win32_* classes and merges results.
    #>
    [CmdletBinding()]
    param(
        [string[]]$Property
    )

    $info = [ordered]@{}
    $ns = 'ROOT\CIMV2'

    # Win32_OperatingSystem
    $os = Send-BrokerQuery -Namespace $ns `
        -Query 'SELECT Caption, Version, BuildNumber, OSArchitecture, LastBootUpTime, FreePhysicalMemory, TotalVisibleMemorySize FROM Win32_OperatingSystem'
    if ($os) {
        $o = $os[0]
        $info['OsName'] = $o.Caption
        $info['OsVersion'] = $o.Version
        $info['OsBuildNumber'] = $o.BuildNumber
        $info['OsArchitecture'] = $o.OSArchitecture
        $info['OsLastBootUpTime'] = $o.LastBootUpTime
        $info['OsFreePhysicalMemory'] = $o.FreePhysicalMemory
        $info['OsTotalVisibleMemorySize'] = $o.TotalVisibleMemorySize
    }

    # Win32_ComputerSystem
    $cs = Send-BrokerQuery -Namespace $ns `
        -Query 'SELECT Name, Domain, Manufacturer, Model, TotalPhysicalMemory, NumberOfLogicalProcessors FROM Win32_ComputerSystem'
    if ($cs) {
        $c = $cs[0]
        $info['CsName'] = $c.Name
        $info['CsDomain'] = $c.Domain
        $info['CsManufacturer'] = $c.Manufacturer
        $info['CsModel'] = $c.Model
        $info['CsPhysicallyInstalledMemory'] = $c.TotalPhysicalMemory
        $info['CsNumberOfLogicalProcessors'] = $c.NumberOfLogicalProcessors
    }

    # Win32_BIOS
    $bios = Send-BrokerQuery -Namespace $ns `
        -Query 'SELECT SerialNumber, SMBIOSBIOSVersion, ReleaseDate FROM Win32_BIOS'
    if ($bios) {
        $b = $bios[0]
        $info['BiosSerialNumber'] = $b.SerialNumber
        $info['BiosSMBIOSBIOSVersion'] = $b.SMBIOSBIOSVersion
        $info['BiosReleaseDate'] = $b.ReleaseDate
    }

    # Win32_Processor
    $proc = Send-BrokerQuery -Namespace $ns `
        -Query 'SELECT Name, NumberOfCores, NumberOfLogicalProcessors, MaxClockSpeed FROM Win32_Processor'
    if ($proc) {
        $p = $proc[0]
        $info['CsProcessors'] = $p.Name
        $info['CsNumberOfCores'] = $p.NumberOfCores
        $info['CsMaxClockSpeed'] = $p.MaxClockSpeed
    }

    # ConvertTo-PsObject casts [ordered]@{} to [PSCustomObject] in FullLanguage,
    # enabling Select-Object/Format-Table to work on the result.
    if ($Property) {
        $filtered = [ordered]@{}
        foreach ($p in $Property) {
            if ($info.Keys -contains $p) { $filtered[$p] = $info[$p] }
        }
        return ConvertTo-PsObject $filtered
    }
    return ConvertTo-PsObject $info
}

function Get-Process {
    <#
    .SYNOPSIS
        Returns a broker-mediated summary of system processes.
        WorkingSet, WorkingSet64, and WS are Int64 byte counts.
        FileVersionInfo returns executable version metadata instead of summaries.
    #>
    [CmdletBinding(DefaultParameterSetName = 'Name')]
    param(
        [Parameter(Position = 0, ParameterSetName = 'Name')]
        [Alias('ProcessName')]
        [string[]]$Name,

        [Parameter(Mandatory, ParameterSetName = 'Id')]
        [int[]]$Id,

        [switch]$FileVersionInfo
    )

    $filterById = $PSBoundParameters.Keys -contains 'Id'
    $filterByName = $PSBoundParameters.Keys -contains 'Name'
    $selectorCount = if ($filterById) { $Id.Count } elseif ($filterByName) { $Name.Count } else { 0 }
    if ($selectorCount -gt 100) {
        Write-Error -Message 'Get-Process supports at most 100 explicit selectors per call.' `
            -ErrorId 'TooManyProcessSelectors' -Category InvalidArgument `
            -TargetObject $selectorCount
        return @()
    }

    $query = 'SELECT Name, ProcessId, KernelModeTime, UserModeTime, WorkingSetSize FROM Win32_Process'
    if ($filterById) {
        $clauses = @($Id | Where-Object { $_ -ge 0 } |
            ForEach-Object { "ProcessId = $_" })
        # Preserve native not-found behavior for negative IDs without sending
        # signed ProcessId values across the broker boundary.
        if ($clauses.Count -eq 0) { $clauses = @('ProcessId = 4294967295') }
        $query += ' WHERE ' + ($clauses -join ' OR ')
    }
    elseif ($filterByName) {
        $hasWildcard = $false
        foreach ($pattern in $Name) {
            if ($pattern -match '[*?\[]') {
                $hasWildcard = $true
                break
            }
        }
        if (-not $hasWildcard) {
            $clauses = @()
            foreach ($pattern in $Name) {
                $normalizedPattern = $pattern -replace '\.exe$', ''
                if ($normalizedPattern -eq 'Idle') {
                    $clauses += 'ProcessId = 0'
                    continue
                }
                $escapedName = $normalizedPattern -replace "'", "''"
                $clauses += "Name = '$escapedName'"
                $clauses += "Name = '$($escapedName).exe'"
            }
            if ($clauses.Count -gt 0) {
                $query += ' WHERE ' + ($clauses -join ' OR ')
            }
        }
    }

    $response = Send-BrokerQuery -Namespace 'ROOT\CIMV2' -Query $query `
        -IncludeMetadata
    if ($null -eq $response) {
        return @()
    }

    $rows = @($response.rows | Where-Object { $null -ne $_ })
    $truncatedProperty = $response.PSObject.Properties['truncated']
    $truncated = $null -ne $truncatedProperty -and $truncatedProperty.Value
    $matchedIds = @{}
    $matchedNames = @{}
    $results = @(
        foreach ($row in $rows) {
            $processId = [int]$row.ProcessId
            $processName = [string]$row.Name -replace '\.exe$', ''
            if ($processId -eq 0) {
                $processName = 'Idle'
            }

            if ($filterById -and $Id -notcontains $processId) {
                continue
            }
            if ($filterById) {
                $matchedIds[[string]$processId] = $true
            }

            if ($filterByName) {
                $matchesName = $false
                foreach ($pattern in $Name) {
                    $normalizedPattern = $pattern -replace '\.exe$', ''
                    if ($processName -like $normalizedPattern) {
                        $matchesName = $true
                        if ($pattern -notmatch '[*?\[]') {
                            $matchedNames[$pattern] = $true
                        }
                        break
                    }
                }
                if (-not $matchesName) {
                    continue
                }
            }

            $kernelTime = [double]$row.KernelModeTime
            $userTime = [double]$row.UserModeTime
            $workingSet = [long]$row.WorkingSetSize
            $summary = @{
                ProcessName  = $processName
                Name         = $processName
                Id           = $processId
                CPU          = ($kernelTime + $userTime) / 10000000
                WorkingSet   = $workingSet
                WorkingSet64 = $workingSet
                WS           = $workingSet
            }
            ConvertTo-PsObject $summary
        }
    )

    if ($truncated) {
        Write-Warning "Process results truncated at $($rows.Count) entries; additional matching processes were omitted. Use -Id or a more specific -Name filter to narrow the query."
    }
    else {
        if ($filterById) {
            foreach ($requestedId in $Id) {
                if (-not $matchedIds.ContainsKey([string]$requestedId)) {
                    Write-Error -Message "Cannot find a process with the process identifier $requestedId." `
                        -ErrorId 'NoProcessFoundForGivenId' -Category ObjectNotFound `
                        -TargetObject $requestedId
                }
            }
        }
        elseif ($filterByName) {
            foreach ($requestedName in $Name) {
                if ($requestedName -notmatch '[*?\[]' -and
                    -not $matchedNames.ContainsKey($requestedName)) {
                    Write-Error -Message "Cannot find a process with the name '$requestedName'." `
                        -ErrorId 'NoProcessFoundForGivenName' -Category ObjectNotFound `
                        -TargetObject $requestedName
                }
            }
        }
    }

    if (-not $FileVersionInfo) {
        return $results
    }

    # Only selected PIDs cross this boundary, never caller-supplied paths.
    # Batch wildcard/unfiltered results to the native operation's 100-PID cap.
    for ($offset = 0; $offset -lt $results.Count; $offset += 100) {
        $processIds = @($results | Select-Object -Skip $offset -First 100 |
            ForEach-Object { $_.Id })
        $request = @{
            type        = 'process_version_query'
            process_ids = $processIds
            request_id  = [guid]::NewGuid().ToString()
        } | ConvertTo-Json -Compress
        $versions = @(Send-BrokerParsed -JsonPayload $request -DataField 'rows' |
            Where-Object { $null -ne $_ })
        foreach ($version in $versions) {
            if ($version.status -ne 'ok') {
                Write-Error -Message $version.message `
                    -ErrorId $version.error_code -Category $version.error_category `
                    -TargetObject $version.ProcessId
                continue
            }
            ConvertTo-PsObject @{
                FileName    = $version.FileName
                ProductName = $version.ProductName
                CompanyName = $version.CompanyName
                FileVersion = $version.FileVersion
            }
        }
    }
}

#endregion

function Get-PSDrive {
    [CmdletBinding()]
    param([string]$Name, [string]$PSProvider, [switch]$Literal)
    # Translate BrokerFileSystem filter to the real provider name.
    if ($PSProvider -and $PSProvider -match 'FileSystem') {
        $PSBoundParameters['PSProvider'] = 'BrokerFileSystem'
    }
    Microsoft.PowerShell.Management\Get-PSDrive @PSBoundParameters
}

#region Track 2: CDXML Replacement Cmdlets

#region ROOT\CIMV2

function Get-HotFix {
    [CmdletBinding()]
    param(
        [Parameter(Position = 0)]
        [Alias('Id')]
        [string]$HotFixId,

        [string]$Description,

        [string]$ComputerName  # Ignored (local broker)
    )

    $wql = 'SELECT * FROM Win32_QuickFixEngineering'
    $filters = @{}
    if ($HotFixId) { $filters['HotFixID'] = $HotFixId }
    if ($Description) { $filters['Description'] = $Description }
    $wql += ConvertTo-WqlFilter -Filters $filters

    return Send-BrokerQuery -Namespace 'ROOT\CIMV2' -Query $wql `
        -PSTypeNameHint 'System.Management.ManagementObject#root\cimv2\Win32_QuickFixEngineering'
}

function Get-PnpDevice {
    [CmdletBinding()]
    param(
        [string]$Class,
        [string]$Status,
        [string]$InstanceId,
        [string]$FriendlyName,
        [switch]$PresentOnly
    )

    $wql = 'SELECT * FROM Win32_PnPEntity'
    $filters = @{}
    if ($Class) { $filters['PNPClass'] = $Class }
    if ($Status) { $filters['Status'] = $Status }
    if ($InstanceId) { $filters['DeviceID'] = $InstanceId }
    if ($FriendlyName) { $filters['Name'] = $FriendlyName }
    if ($PresentOnly) { $filters['Present'] = $true }
    $wql += ConvertTo-WqlFilter -Filters $filters

    $results = Send-BrokerQuery -Namespace 'ROOT\CIMV2' -Query $wql `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/CIMV2/Win32_PnPEntity'

    # Map WMI property names to the names consumers of Get-PnpDevice expect.
    foreach ($obj in $results) {
        $obj | Add-Member -NotePropertyName 'Class' -NotePropertyValue $obj.PNPClass -ErrorAction SilentlyContinue
        $obj | Add-Member -NotePropertyName 'FriendlyName' -NotePropertyValue $obj.Name -ErrorAction SilentlyContinue
        $obj | Add-Member -NotePropertyName 'InstanceId' -NotePropertyValue $obj.DeviceID -ErrorAction SilentlyContinue
        $problem = if ($null -ne $obj.ConfigManagerErrorCode) { [uint32]$obj.ConfigManagerErrorCode } else { $null }
        $obj | Add-Member -NotePropertyName 'Problem' -NotePropertyValue $problem -ErrorAction SilentlyContinue
    }

    return $results
}

function Get-AudioDevice {
    [CmdletBinding()]
    param(
        [Parameter(Position = 0)]
        [string]$Name
    )

    $wql = 'SELECT * FROM Win32_SoundDevice'
    $filters = @{}
    if ($Name) { $filters['Name'] = $Name }
    $wql += ConvertTo-WqlFilter -Filters $filters

    return Send-BrokerQuery -Namespace 'ROOT\CIMV2' -Query $wql `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/CIMV2/Win32_SoundDevice'
}

function Get-WindowsOptionalFeature {
    [CmdletBinding(DefaultParameterSetName = 'Online')]
    param(
        [Parameter(ParameterSetName = 'Online')]
        [switch]$Online,

        [Parameter(ParameterSetName = 'Online')]
        [string]$FeatureName,

        [string]$PackageName,
        [string]$LogPath,
        [string]$ScratchDirectory,
        [switch]$NoRestart
    )

    if (-not $Online) {
        throw 'Get-WindowsOptionalFeature proxy supports only the -Online parameter set.'
    }

    $wql = 'SELECT * FROM Win32_OptionalFeature'
    $filters = @{}
    if ($FeatureName) { $filters['Name'] = $FeatureName }
    $wql += ConvertTo-WqlFilter -Filters $filters

    $results = Send-BrokerQuery -Namespace 'ROOT\CIMV2' -Query $wql `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/CIMV2/Win32_OptionalFeature'

    $stateMap = @{
        1 = 'Enabled'
        2 = 'Disabled'
        3 = 'Absent'
        4 = 'Unknown'
    }
    foreach ($obj in $results) {
        $obj | Add-Member -NotePropertyName 'FeatureName' -NotePropertyValue $obj.Name -ErrorAction SilentlyContinue
        $obj | Add-Member -NotePropertyName 'DisplayName' -NotePropertyValue $obj.Caption -ErrorAction SilentlyContinue
        if ($null -ne $obj.InstallState) {
            $obj | Add-Member -NotePropertyName 'State' -NotePropertyValue $stateMap[[int]$obj.InstallState] -ErrorAction SilentlyContinue
        }
    }

    return $results
}

function Get-PnpDeviceProperty {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [string]$InstanceId,
        [string[]]$KeyName
    )

    $wql = 'SELECT * FROM Win32_PnPEntity'
    $wql += ConvertTo-WqlFilter -Filters @{ DeviceID = $InstanceId }
    $results = Send-BrokerQuery -Namespace 'ROOT\CIMV2' -Query $wql `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/CIMV2/Win32_PnPEntity'

    if (-not $results) { return $null }

    $device = $results | Select-Object -First 1
    if ($KeyName) {
        $props = @()
        foreach ($key in $KeyName) {
            # Map DEVPKEY names to Win32_PnPEntity WMI property names.
            $wmiProp = switch -Wildcard ($key) {
                'DEVPKEY_Device_DeviceDesc'      { 'Description' }
                'DEVPKEY_Device_FriendlyName'    { 'Name' }
                'DEVPKEY_Device_Manufacturer'    { 'Manufacturer' }
                'DEVPKEY_Device_HardwareIds'     { 'HardwareID' }
                'DEVPKEY_Device_CompatibleIds'   { 'CompatibleID' }
                'DEVPKEY_Device_Class'           { 'PNPClass' }
                'DEVPKEY_Device_ClassGuid'       { 'ClassGuid' }
                'DEVPKEY_Device_Service'         { 'Service' }
                'DEVPKEY_Device_ProblemCode'     { 'ConfigManagerErrorCode' }
                'DEVPKEY_NAME'                   { 'Caption' }
                default                          { $null }
            }
            $val = if ($wmiProp) { $device.$wmiProp } else { $null }
            if ($wmiProp -eq 'ConfigManagerErrorCode' -and $null -ne $val) {
                $val = [uint32]$val
            }
            $h = @{
                InstanceId = $InstanceId
                KeyName    = $key
                Data       = $val
                Type       = if ($null -ne $val) { $val.GetType().Name } else { 'Unknown' }
            }
            $props += ConvertTo-PsObject $h
        }
        return $props
    }

    return $device
}

function Get-Service {
    [CmdletBinding()]
    param(
        [Parameter(Position = 0)]
        [string[]]$Name,

        [string[]]$DisplayName
    )

    $hasWildcard = $false
    foreach ($pattern in @($Name) + @($DisplayName)) {
        if (Test-WildcardPattern $pattern) { $hasWildcard = $true }
    }

    # Like the real cmdlet, a literal -Name also matches a display name.
    # Wildcards can't be expressed in WQL, so they are matched below instead.
    $wql = 'SELECT * FROM Win32_Service'
    $clauses = @()
    foreach ($n in $Name) {
        $escaped = $n -replace "'", "''"
        $clauses += "Name = '$escaped'"
        $clauses += "DisplayName = '$escaped'"
    }
    foreach ($d in $DisplayName) {
        $clauses += "DisplayName = '$($d -replace "'", "''")'"
    }
    if ($clauses.Count -gt 0 -and -not $hasWildcard) {
        $wql += ' WHERE ' + ($clauses -join ' OR ')
    }

    $response = Send-BrokerQuery -Namespace 'ROOT\CIMV2' -Query $wql -IncludeMetadata
    if ($null -eq $response) {
        return
    }

    $rows = @($response.rows | Where-Object { $null -ne $_ })
    $truncatedProperty = $response.PSObject.Properties['truncated']
    $truncated = $null -ne $truncatedProperty -and $truncatedProperty.Value
    $results = @(
        foreach ($obj in $rows) {
            if ($hasWildcard) {
                $matched = $false
                foreach ($n in $Name) {
                    if ($obj.Name -like $n -or (-not (Test-WildcardPattern $n) -and $obj.DisplayName -eq $n)) { $matched = $true }
                }
                foreach ($d in $DisplayName) {
                    if ($obj.DisplayName -like $d) { $matched = $true }
                }
                if (-not $matched) { continue }
            }

            try { $obj.PSObject.TypeNames.Insert(0, 'Microsoft.Management.Infrastructure.CimInstance#ROOT/CIMV2/Win32_Service') } catch {}
            # Win32_Service.Status is WMI health ("OK"). Get-Service reports the run
            # state (Win32_Service.State) as Status and the start mode as StartType.
            $obj | Add-Member -NotePropertyName 'Status' -NotePropertyValue ([string]$obj.State -replace ' ', '') -Force
            $startType = if ($obj.StartMode -eq 'Auto') { 'Automatic' } else { $obj.StartMode }
            $obj | Add-Member -NotePropertyName 'StartType' -NotePropertyValue $startType -Force
            $obj
        }
    )

    # A truncated response may omit requested services, so only report them as
    # missing when the result set is complete.
    if ($truncated) {
        Write-Warning "Service results truncated at $($rows.Count) entries; additional matching services were omitted. Use a more specific -Name or -DisplayName filter to narrow the query."
    }
    else {
        foreach ($n in $Name) {
            if (-not (Test-WildcardPattern $n) -and @($results | Where-Object { $_.Name -eq $n -or $_.DisplayName -eq $n }).Count -eq 0) {
                Write-Error -Message "Cannot find any service with service name '$n'." `
                    -ErrorId 'NoServiceFoundForGivenName' -Category ObjectNotFound -TargetObject $n
            }
        }
        foreach ($d in $DisplayName) {
            if (-not (Test-WildcardPattern $d) -and @($results | Where-Object { $_.DisplayName -eq $d }).Count -eq 0) {
                Write-Error -Message "Cannot find any service with display name '$d'." `
                    -ErrorId 'NoServiceFoundForGivenDisplayName' -Category ObjectNotFound -TargetObject $d
            }
        }
    }

    return $results
}

#endregion
#region ROOT\StandardCimv2

# Native NetAdapter's CDXML module cannot be loaded in LPAC.
enum CopilotNetAdapterAdminStatus {
    Up = 1
    Down = 2
    Testing = 3
}

enum CopilotNetAdapterMediaConnectionState {
    Unknown = 0
    Connected = 1
    Disconnected = 2
}

enum CopilotNetAdapterOperationalStatus {
    Up = 1
    Down = 2
    Testing = 3
    Unknown = 4
    Dormant = 5
    NotPresent = 6
    LowerLayerDown = 7
}

function Format-NetAdapterLinkSpeed {
    param($TransmitLinkSpeed)

    if ($null -eq $TransmitLinkSpeed) { return $null }

    # Match NetAdapter\NetAdapter.Format.Helper.psm1's SI units and precision.
    $speed = [decimal]$TransmitLinkSpeed
    $prefixes = @('', 'K', 'M', 'G', 'T')
    $unit = 0
    while ($speed -ge 1000 -and $unit -lt $prefixes.Count - 1) {
        $speed /= 1000
        $unit++
    }
    # Integer casts round to even without calling Math in ConstrainedLanguage.
    # https://learn.microsoft.com/powershell/module/microsoft.powershell.core/about/about_type_conversion?view=powershell-7.5#numeric-type-conversion
    if ($speed -ne [long]$speed) {
        # Preserve one decimal place even when rounding to an integer.
        $speed = [decimal][long]($speed * 10) * [decimal]'0.1'
    }
    return "$speed $($prefixes[$unit])bps"
}

function Get-NetAdapterStatus {
    param($Adapter)

    # Match NetAdapter\NetAdapter.Types.ps1xml using the documented CIM enums:
    # https://learn.microsoft.com/windows/win32/fwp/wmi/netadaptercimprov/msft-netadapter#properties
    $adapterStatus = switch ($Adapter.InterfaceOperationalStatus) {
        1 { 'Up' }
        2 {
            if ($Adapter.InterfaceAdminStatus -eq 2) {
                'Disabled'
            } else {
                $reasons = @()
                if ($Adapter.OperationalStatusDownDefaultPortNotAuthenticated) {
                    $reasons += 'Not Authenticated'
                }
                if ($Adapter.OperationalStatusDownMediaDisconnected) {
                    $reasons += 'Disconnected'
                }
                if ($Adapter.OperationalStatusDownLowPowerState) {
                    $reasons += 'Low Power State'
                }
                if ($reasons.Count -gt 0) { $reasons -join ', ' }
            }
        }
        3 { 'Testing' }
        4 { 'Unknown' }
        5 { 'Dormant' }
        6 { 'Not Present' }
        7 { 'Lower Layer Down' }
    }
    return $adapterStatus
}

function Add-NetAdapterProperties {
    param($Adapter)

    $adapterStatus = Get-NetAdapterStatus -Adapter $Adapter
    $Adapter | Add-Member -NotePropertyName 'Status' -NotePropertyValue $adapterStatus -Force
    $linkSpeed = Format-NetAdapterLinkSpeed -TransmitLinkSpeed $Adapter.TransmitLinkSpeed
    $Adapter | Add-Member -NotePropertyName 'LinkSpeed' -NotePropertyValue $linkSpeed -Force

    # Read-only counterparts of NetAdapter.Types.ps1xml's calculated properties.
    # Getters retain native enum serialization and lazy error behavior.
    $getters = @{
        MacAddress = {
            if ($this.NetworkAddresses -and $this.NetworkAddresses.Count -gt 0) {
                return ([string]$this.NetworkAddresses[0] -replace '(.{2})(?=.)', '$1-')
            }
            return ''
        }
        MediaType = {
            switch ($this.NdisMedium) {
                0 { '802.3' }
                3 { 'WAN' }
                9 { 'Wireless WAN' }
                12 { 'Connection Oriented WAN' }
                15 { 'Tunnel' }
                16 { 'Native 802.11' }
                17 { 'Loopback' }
                18 { 'WiMAX' }
                19 { 'IP' }
                default { 'Unknown' }
            }
        }
        PhysicalMediaType = {
            switch ($this.NdisPhysicalMedium) {
                0 { 'Unspecified' }
                1 { 'Wireless LAN' }
                2 { 'Cable Modem' }
                8 { 'Wireless WAN' }
                9 { 'Native 802.11' }
                10 { 'BlueTooth' }
                11 { 'Infiniband' }
                12 { 'WiMAX' }
                13 { 'UWB' }
                14 { '802.3' }
                16 { 'IRDA' }
                17 { 'Wired WAN' }
                18 { 'Wired Connection Oriented WAN' }
                19 { 'Other' }
                default { 'Unknown' }
            }
        }
        AdminStatus = { [CopilotNetAdapterAdminStatus][uint32]$this.InterfaceAdminStatus }
        MediaConnectionState = { [CopilotNetAdapterMediaConnectionState][uint32]$this.MediaConnectState }
        ifOperStatus = { [CopilotNetAdapterOperationalStatus][uint32]$this.InterfaceOperationalStatus }
        DriverInformation = {
            $information = "Driver Date $($this.DriverDate) Version $($this.DriverVersionString)"
            if ($null -ne $this.DriverMajorNdisVersion) {
                $information += " NDIS $($this.DriverMajorNdisVersion).$($this.DriverMinorNdisVersion)"
            }
            return $information
        }
        DriverFileName = { Split-Path $this.DriverName -Leaf }
        NdisVersion = {
            # The native getter emits no value for a missing or zero major version.
            if ($this.DriverMajorNdisVersion) {
                "$($this.DriverMajorNdisVersion).$($this.DriverMinorNdisVersion)"
            }
        }
    }
    foreach ($getter in $getters.GetEnumerator()) {
        $Adapter | Add-Member -MemberType ScriptProperty -Name $getter.Key -Value $getter.Value -Force
    }
    $aliases = @{
        ifAlias = 'Name'
        InterfaceAlias = 'Name'
        ifIndex = 'InterfaceIndex'
        ifDesc = 'InterfaceDescription'
        ifName = 'InterfaceName'
        DriverVersion = 'DriverVersionString'
        LinkLayerAddress = 'MacAddress'
    }
    foreach ($alias in $aliases.GetEnumerator()) {
        $Adapter | Add-Member -MemberType AliasProperty -Name $alias.Key -Value $alias.Value -Force
    }
}

function Get-NetAdapter {
    [CmdletBinding()]
    param(
        [Parameter(Position = 0)]
        [string]$Name,

        [string]$InterfaceDescription,

        [uint32]$InterfaceIndex,

        [switch]$Physical,

        [switch]$IncludeHidden
    )

    $wql = 'SELECT * FROM MSFT_NetAdapter'
    $filters = @{}
    if ($Name) { $filters['Name'] = $Name }
    if ($InterfaceDescription) { $filters['InterfaceDescription'] = $InterfaceDescription }
    if ($PSBoundParameters.Keys -contains 'InterfaceIndex') { $filters['InterfaceIndex'] = $InterfaceIndex }
    if ($Physical) { $filters['ConnectorPresent'] = $true }
    if (-not $IncludeHidden) { $filters['Hidden'] = $false }
    $wql += ConvertTo-WqlFilter -Filters $filters

    $results = Send-BrokerQuery -Namespace 'ROOT\StandardCimv2' -Query $wql `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/StandardCimv2/MSFT_NetAdapter'

    # Native NetAdapter type extensions are not loaded in the sandbox.
    foreach ($adapter in $results) {
        Add-NetAdapterProperties -Adapter $adapter
    }
    return $results
}

function Get-NetAdapterStatistics {
    [CmdletBinding()]
    param(
        [Parameter(Position = 0)]
        [string]$Name,
        [string]$InterfaceDescription
    )

    $wql = 'SELECT * FROM MSFT_NetAdapterStatisticsSettingData'
    $filters = @{}
    if ($Name) { $filters['Name'] = $Name }
    if ($InterfaceDescription) { $filters['InterfaceDescription'] = $InterfaceDescription }
    $wql += ConvertTo-WqlFilter -Filters $filters

    return Send-BrokerQuery -Namespace 'ROOT\StandardCimv2' -Query $wql `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/StandardCimv2/MSFT_NetAdapterStatisticsSettingData'
}

function Get-NetAdapterPowerManagement {
    [CmdletBinding()]
    param(
        [Parameter(Position = 0, ValueFromPipelineByPropertyName = $true)]
        [Alias('ifAlias', 'InterfaceAlias')]
        [string[]]$Name,
        [Parameter(ValueFromPipelineByPropertyName = $true)]
        [Alias('ifDesc', 'InstanceID')]
        [string[]]$InterfaceDescription,
        [Parameter(ValueFromPipeline = $true)]
        [object]$InputObject
    )

    process {
        $wql = 'SELECT * FROM MSFT_NetAdapterPowerManagementSettingData'
        $filters = @{}
        if ($InputObject -and $null -ne $InputObject.Name) {
            $filters['Name'] = $InputObject.Name
        }
        if ($InputObject -and $null -ne $InputObject.InterfaceDescription) {
            $filters['InterfaceDescription'] = $InputObject.InterfaceDescription
        }
        if ($Name) { $filters['Name'] = $Name }
        if ($InterfaceDescription) { $filters['InterfaceDescription'] = $InterfaceDescription }
        $wql += ConvertTo-WqlFilter -Filters $filters

        Send-BrokerQuery -Namespace 'ROOT\StandardCimv2' -Query $wql `
            -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/StandardCimv2/MSFT_NetAdapterPowerManagementSettingData'
    }
}

function Get-NetFirewallProfile {
    [CmdletBinding()]
    param(
        [Parameter(Position = 0)]
        [string]$Name,
        [string]$Profile
    )

    $wql = 'SELECT * FROM MSFT_NetFirewallProfile'
    $filters = @{}
    if ($Name) { $filters['Name'] = $Name }
    if ($Profile) { $filters['Profile'] = $Profile }
    $wql += ConvertTo-WqlFilter -Filters $filters

    return Send-BrokerQuery -Namespace 'ROOT\StandardCimv2' -Query $wql `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/StandardCimv2/MSFT_NetFirewallProfile'
}

function Get-NetFirewallRule {
    [CmdletBinding()]
    param(
        [Parameter(Position = 0)]
        [string]$DisplayName,
        [string]$Name,
        [ValidateSet('Enabled', 'Disabled')]
        [string]$Enabled,
        [ValidateSet('Inbound', 'Outbound')]
        [string]$Direction,
        [ValidateSet('Allow', 'Block')]
        [string]$Action
    )

    $wql = 'SELECT * FROM MSFT_NetFirewallRule'
    $filters = @{}
    if ($DisplayName) { $filters['DisplayName'] = $DisplayName }
    if ($Name) { $filters['InstanceID'] = $Name }
    if ($Enabled) { $filters['Enabled'] = if ($Enabled -eq 'Enabled') { [uint32]1 } else { [uint32]2 } }
    if ($Direction) { $filters['Direction'] = if ($Direction -eq 'Inbound') { [uint32]1 } else { [uint32]2 } }
    if ($Action) { $filters['Action'] = if ($Action -eq 'Allow') { [uint32]2 } else { [uint32]4 } }
    $wql += ConvertTo-WqlFilter -Filters $filters

    $results = Send-BrokerQuery -Namespace 'ROOT\StandardCimv2' -Query $wql `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/StandardCimv2/MSFT_NetFirewallRule'

    # Map numeric enums to friendly names in output.
    $revEnabled = @{ 1 = 'Enabled'; 2 = 'Disabled' }
    $revDirection = @{ 1 = 'Inbound'; 2 = 'Outbound' }
    $revAction = @{ 2 = 'Allow'; 4 = 'Block' }
    foreach ($obj in $results) {
        if ($null -ne $obj.Enabled) {
            $obj | Add-Member -NotePropertyName 'Enabled' -NotePropertyValue $revEnabled[[int]$obj.Enabled] -Force
        }
        if ($null -ne $obj.Direction) {
            $obj | Add-Member -NotePropertyName 'Direction' -NotePropertyValue $revDirection[[int]$obj.Direction] -Force
        }
        if ($null -ne $obj.Action) {
            $obj | Add-Member -NotePropertyName 'Action' -NotePropertyValue $revAction[[int]$obj.Action] -Force
        }
    }
    return $results
}

function Get-NetIPAddress {
    [CmdletBinding()]
    param(
        [Parameter(Position = 0)]
        [string]$InterfaceAlias,
        [uint32]$InterfaceIndex,
        [ValidateSet('IPv4', 'IPv6')]
        [string]$AddressFamily,
        [string]$IPAddress,
        [ValidateSet('Unicast', 'Anycast')]
        [string]$Type
    )

    $wql = 'SELECT * FROM MSFT_NetIPAddress'
    $filters = @{}
    if ($InterfaceAlias) { $filters['InterfaceAlias'] = $InterfaceAlias }
    if ($PSBoundParameters.Keys -contains 'InterfaceIndex') { $filters['InterfaceIndex'] = $InterfaceIndex }
    if ($AddressFamily -eq 'IPv4') { $filters['AddressFamily'] = 2 }
    elseif ($AddressFamily -eq 'IPv6') { $filters['AddressFamily'] = 23 }
    if ($IPAddress) { $filters['IPAddress'] = $IPAddress }
    if ($Type) {
        $typeMap = @{
            'Unicast' = 1
            'Anycast' = 2
        }
        $filters['Type'] = $typeMap[$Type]
    }
    $wql += ConvertTo-WqlFilter -Filters $filters

    return Send-BrokerQuery -Namespace 'ROOT\StandardCimv2' -Query $wql `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/StandardCimv2/MSFT_NetIPAddress'
}

function Get-NetIPConfiguration {
    [CmdletBinding()]
    param(
        [Parameter(Position = 0)]
        [string]$InterfaceAlias,
        [uint32]$InterfaceIndex,
        [switch]$Detailed
    )

    # NetIPConfiguration is a composite view - query multiple classes.
    # Property access on PSObjects from Send-BrokerParsed works since
    # objects are already parsed in FullLanguage.
    $adapters = @(Get-NetAdapter)
    $results = @()

    foreach ($adapter in $adapters) {
        if ($InterfaceAlias -and $adapter.Name -ne $InterfaceAlias) { continue }
        if ($PSBoundParameters.Keys -contains 'InterfaceIndex' -and $adapter.InterfaceIndex -ne $InterfaceIndex) { continue }

        $ifIndex = $adapter.InterfaceIndex
        $ipAddresses = @(Send-BrokerQuery -Namespace 'ROOT\StandardCimv2' `
            -Query "SELECT * FROM MSFT_NetIPAddress WHERE InterfaceIndex = $ifIndex")
        $dns = @(Send-BrokerQuery -Namespace 'ROOT\StandardCimv2' `
            -Query "SELECT * FROM MSFT_DNSClientServerAddress WHERE InterfaceIndex = $ifIndex")

        $ipv4Addresses = @($ipAddresses | Where-Object { $_.AddressFamily -eq 2 })
        $ipv6Addresses = @($ipAddresses | Where-Object { $_.AddressFamily -eq 23 })
        $dnsServers = @($dns | ForEach-Object { $_.ServerAddresses })

        # Build result as hashtable 