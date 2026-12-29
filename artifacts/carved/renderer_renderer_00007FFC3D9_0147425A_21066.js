 [PSCustomObject]@{} blocked in ConstrainedLanguage.
        $config = @{
            InterfaceAlias       = $adapter.Name
            InterfaceIndex       = $ifIndex
            InterfaceDescription = $adapter.InterfaceDescription
            NetAdapter           = $adapter
            IPv4Address          = $ipv4Addresses.IPAddress
            IPv6Address          = $ipv6Addresses.IPAddress
            AllIPAddresses       = $ipAddresses.IPAddress
            DNSServer            = $dnsServers
            Detailed             = [bool]$Detailed
        }

        if ($Detailed) {
            $routes = @(Send-BrokerQuery -Namespace 'ROOT\StandardCimv2' `
                -Query "SELECT DestinationPrefix, NextHop, AddressFamily FROM MSFT_NetRoute WHERE InterfaceIndex = $ifIndex")
            $config['IPv4DefaultGateway'] = @($routes | Where-Object {
                $_.AddressFamily -eq 2 -and $_.DestinationPrefix -eq '0.0.0.0/0'
            } | ForEach-Object { $_.NextHop })
            $config['IPv6DefaultGateway'] = @($routes | Where-Object {
                $_.AddressFamily -eq 23 -and $_.DestinationPrefix -eq '::/0'
            } | ForEach-Object { $_.NextHop })
        }

        $results += $config
    }

    return $results
}

function Get-NetNeighbor {
    [CmdletBinding()]
    param(
        [string]$InterfaceAlias,
        [uint32]$InterfaceIndex,
        [string]$IPAddress,
        [ValidateSet('Unreachable', 'Incomplete', 'Probe', 'Delay', 'Stale', 'Reachable', 'Permanent')]
        [string]$State
    )

    $wql = 'SELECT * FROM MSFT_NetNeighbor'
    $filters = @{}
    if ($InterfaceAlias) { $filters['InterfaceAlias'] = $InterfaceAlias }
    if ($PSBoundParameters.Keys -contains 'InterfaceIndex') { $filters['InterfaceIndex'] = $InterfaceIndex }
    if ($IPAddress) { $filters['IPAddress'] = $IPAddress }
    if ($State) {
        $stateMap = @{
            'Unreachable' = 0
            'Incomplete' = 1
            'Probe' = 2
            'Delay' = 3
            'Stale' = 4
            'Reachable' = 5
            'Permanent' = 6
        }
        $filters['State'] = $stateMap[$State]
    }
    $wql += ConvertTo-WqlFilter -Filters $filters

    return Send-BrokerQuery -Namespace 'ROOT\StandardCimv2' -Query $wql `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/StandardCimv2/MSFT_NetNeighbor'
}

function Get-NetRoute {
    [CmdletBinding()]
    param(
        [string]$InterfaceAlias,
        [uint32]$InterfaceIndex,
        [string]$DestinationPrefix,
        [ValidateSet('IPv4', 'IPv6')]
        [string]$AddressFamily
    )

    $wql = 'SELECT * FROM MSFT_NetRoute'
    $filters = @{}
    if ($InterfaceAlias) { $filters['InterfaceAlias'] = $InterfaceAlias }
    if ($PSBoundParameters.Keys -contains 'InterfaceIndex') { $filters['InterfaceIndex'] = $InterfaceIndex }
    if ($DestinationPrefix) { $filters['DestinationPrefix'] = $DestinationPrefix }
    if ($AddressFamily -eq 'IPv4') { $filters['AddressFamily'] = 2 }
    elseif ($AddressFamily -eq 'IPv6') { $filters['AddressFamily'] = 23 }
    $wql += ConvertTo-WqlFilter -Filters $filters

    return Send-BrokerQuery -Namespace 'ROOT\StandardCimv2' -Query $wql `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/StandardCimv2/MSFT_NetRoute'
}

function Get-NetTCPConnection {
    [CmdletBinding()]
    param(
        [string]$LocalAddress,
        [uint16]$LocalPort,
        [string]$RemoteAddress,
        [uint16]$RemotePort,
        [ValidateSet('Closed', 'Listen', 'SynSent', 'SynReceived', 'Established',
                     'FinWait1', 'FinWait2', 'CloseWait', 'Closing', 'LastAck', 'TimeWait', 'DeleteTCB')]
        [string]$State
    )

    $wql = 'SELECT * FROM MSFT_NetTCPConnection'
    $filters = @{}
    if ($LocalAddress) { $filters['LocalAddress'] = $LocalAddress }
    if ($PSBoundParameters.Keys -contains 'LocalPort') { $filters['LocalPort'] = $LocalPort }
    if ($RemoteAddress) { $filters['RemoteAddress'] = $RemoteAddress }
    if ($PSBoundParameters.Keys -contains 'RemotePort') { $filters['RemotePort'] = $RemotePort }
    $wql += ConvertTo-WqlFilter -Filters $filters

    return Send-BrokerQuery -Namespace 'ROOT\StandardCimv2' -Query $wql `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/StandardCimv2/MSFT_NetTCPConnection'
}

function Get-DnsClientServerAddress {
    [CmdletBinding()]
    param(
        [Parameter(Position = 0)]
        [string]$InterfaceAlias,
        [uint32]$InterfaceIndex,
        [ValidateSet('IPv4', 'IPv6')]
        [string]$AddressFamily
    )

    $wql = 'SELECT * FROM MSFT_DNSClientServerAddress'
    $filters = @{}
    if ($InterfaceAlias) { $filters['InterfaceAlias'] = $InterfaceAlias }
    if ($PSBoundParameters.Keys -contains 'InterfaceIndex') { $filters['InterfaceIndex'] = $InterfaceIndex }
    if ($AddressFamily -eq 'IPv4') { $filters['AddressFamily'] = 2 }
    elseif ($AddressFamily -eq 'IPv6') { $filters['AddressFamily'] = 23 }
    $wql += ConvertTo-WqlFilter -Filters $filters

    return Send-BrokerQuery -Namespace 'ROOT\StandardCimv2' -Query $wql `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/StandardCimv2/MSFT_DNSClientServerAddress'
}

function Get-NetConnectionProfile {
    [CmdletBinding()]
    param(
        [Parameter(Position = 0)]
        [string]$Name,
        [uint32]$InterfaceIndex,
        [ValidateSet('Disconnected', 'NoTraffic', 'Subnet', 'LocalNetwork', 'Internet')]
        [string]$IPv4Connectivity,
        [ValidateSet('Disconnected', 'NoTraffic', 'Subnet', 'LocalNetwork', 'Internet')]
        [string]$IPv6Connectivity,
        [ValidateSet('Public', 'Private', 'DomainAuthenticated')]
        [string]$NetworkCategory
    )

    $connectivityMap = @{
        'Disconnected'  = [uint32]0
        'NoTraffic'     = [uint32]1
        'Subnet'        = [uint32]2
        'LocalNetwork'  = [uint32]3
        'Internet'      = [uint32]4
    }
    $categoryMap = @{
        'Public'              = [uint32]0
        'Private'             = [uint32]1
        'DomainAuthenticated' = [uint32]2
    }

    $wql = 'SELECT * FROM MSFT_NetConnectionProfile'
    $filters = @{}
    if ($Name) { $filters['Name'] = $Name }
    if ($PSBoundParameters.ContainsKey('InterfaceIndex')) {
        $filters['InterfaceIndex'] = $InterfaceIndex
    }
    if ($IPv4Connectivity) { $filters['IPv4Connectivity'] = $connectivityMap[$IPv4Connectivity] }
    if ($IPv6Connectivity) { $filters['IPv6Connectivity'] = $connectivityMap[$IPv6Connectivity] }
    if ($NetworkCategory) { $filters['NetworkCategory'] = $categoryMap[$NetworkCategory] }
    $wql += ConvertTo-WqlFilter -Filters $filters

    $results = Send-BrokerQuery -Namespace 'ROOT\StandardCimv2' -Query $wql `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/StandardCimv2/MSFT_NetConnectionProfile'

    # Map numeric enums to friendly names in output.
    $revConnectivity = @{ 0 = 'Disconnected'; 1 = 'NoTraffic'; 2 = 'Subnet'; 3 = 'LocalNetwork'; 4 = 'Internet' }
    $revCategory = @{ 0 = 'Public'; 1 = 'Private'; 2 = 'DomainAuthenticated' }
    foreach ($obj in $results) {
        if ($null -ne $obj.IPv4Connectivity) {
            $obj | Add-Member -NotePropertyName 'IPv4Connectivity' -NotePropertyValue $revConnectivity[[int]$obj.IPv4Connectivity] -Force
        }
        if ($null -ne $obj.IPv6Connectivity) {
            $obj | Add-Member -NotePropertyName 'IPv6Connectivity' -NotePropertyValue $revConnectivity[[int]$obj.IPv6Connectivity] -Force
        }
        if ($null -ne $obj.NetworkCategory) {
            $obj | Add-Member -NotePropertyName 'NetworkCategory' -NotePropertyValue $revCategory[[int]$obj.NetworkCategory] -Force
        }
    }
    return $results
}

function Get-Printer {
    [CmdletBinding()]
    param(
        [Parameter(Position = 0)]
        [string]$Name,
        [string]$ComputerName
    )

    $wql = 'SELECT * FROM MSFT_Printer'
    $filters = @{}
    if ($Name) { $filters['Name'] = $Name }
    $wql += ConvertTo-WqlFilter -Filters $filters

    return Send-BrokerQuery -Namespace 'ROOT\StandardCimv2' -Query $wql `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/StandardCimv2/MSFT_Printer'
}

function Get-PrintConfiguration {
    [CmdletBinding()]
    param(
        [Parameter(Position = 0)]
        [Alias('PN')]
        [string]$PrinterName,
        [Parameter(ValueFromPipeline = $true)]
        [Alias('Printer')]
        [object]$PrinterObject,
        [Alias('Computer', 'CN')]
        [string]$ComputerName
    )

    process {
        # MSFT_PrinterConfiguration can't be enumerated with WQL; the real
        # cmdlet calls its GetByPrinterName method, which the broker doesn't
        # support.
        Write-Error -Message 'Get-PrintConfiguration is not supported in this environment.' `
            -ErrorId 'PrintConfigurationNotSupported' -Category NotImplemented
    }
}

function Get-PrinterDriver {
    [CmdletBinding()]
    param(
        [Parameter(Position = 0)]
        [string]$Name,
        [string]$PrinterEnvironment,
        [Alias('Computer', 'CN')]
        [string]$ComputerName
    )

    $wql = 'SELECT * FROM MSFT_PrinterDriver'
    $filters = @{}
    if ($Name) { $filters['Name'] = $Name }
    if ($PrinterEnvironment) { $filters['PrinterEnvironment'] = $PrinterEnvironment }
    if ($ComputerName) { $filters['ComputerName'] = $ComputerName }
    $wql += ConvertTo-WqlFilter -Filters $filters

    return Send-BrokerQuery -Namespace 'ROOT\StandardCimv2' -Query $wql `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/StandardCimv2/MSFT_PrinterDriver'
}

function Get-PrinterPort {
    [CmdletBinding()]
    param(
        [Parameter(Position = 0)]
        [string]$Name,
        [Alias('Computer', 'CN')]
        [string]$ComputerName
    )

    $wql = 'SELECT * FROM MSFT_PrinterPort'
    $filters = @{}
    if ($Name) { $filters['Name'] = $Name }
    if ($ComputerName) { $filters['ComputerName'] = $ComputerName }
    $wql += ConvertTo-WqlFilter -Filters $filters

    return Send-BrokerQuery -Namespace 'ROOT\StandardCimv2' -Query $wql `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/StandardCimv2/MSFT_PrinterPort'
}

function Get-PrintJob {
    [CmdletBinding()]
    param(
        [Parameter(Position = 0)]
        [Alias('PN')]
        [string]$PrinterName,
        [uint32]$ID,
        [Parameter(ValueFromPipeline = $true)]
        [Alias('Printer')]
        [object]$PrinterObject,
        [Alias('Computer', 'CN')]
        [string]$ComputerName
    )

    process {
        $wql = 'SELECT * FROM MSFT_PrintJob'
        $filters = @{}
        if ($PrinterObject -and $null -ne $PrinterObject.Name) {
            $filters['PrinterName'] = $PrinterObject.Name
        }
        if ($PSBoundParameters.ContainsKey('PrinterName')) {
            $filters['PrinterName'] = $PrinterName
        }
        if ($PSBoundParameters.ContainsKey('ComputerName')) {
            $filters['ComputerName'] = $ComputerName
        }
        if ($PSBoundParameters.ContainsKey('ID')) { $filters['Id'] = $ID }
        $wql += ConvertTo-WqlFilter -Filters $filters

        Send-BrokerQuery -Namespace 'ROOT\StandardCimv2' -Query $wql `
            -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/StandardCimv2/MSFT_PrintJob'
    }
}

#endregion
#region ROOT\Microsoft\Windows\Storage

function Get-Disk {
    [CmdletBinding()]
    param(
        [Parameter(Position = 0)]
        [uint32]$Number,
        [string]$FriendlyName,
        [string]$SerialNumber,
        [string]$Path
    )

    $wql = 'SELECT * FROM MSFT_Disk'
    $filters = @{}
    if ($PSBoundParameters.Keys -contains 'Number') { $filters['Number'] = $Number }
    if ($FriendlyName) { $filters['FriendlyName'] = $FriendlyName }
    if ($SerialNumber) { $filters['SerialNumber'] = $SerialNumber }
    $wql += ConvertTo-WqlFilter -Filters $filters

    return Send-BrokerQuery -Namespace 'ROOT\Microsoft\Windows\Storage' -Query $wql `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/Microsoft/Windows/Storage/MSFT_Disk'
}

function Get-Partition {
    [CmdletBinding()]
    param(
        [uint32]$DiskNumber,
        [uint32]$PartitionNumber,
        [char]$DriveLetter
    )

    $wql = 'SELECT * FROM MSFT_Partition'
    $filters = @{}
    if ($PSBoundParameters.Keys -contains 'DiskNumber') { $filters['DiskNumber'] = $DiskNumber }
    if ($PSBoundParameters.Keys -contains 'PartitionNumber') { $filters['PartitionNumber'] = $PartitionNumber }
    if ($PSBoundParameters.Keys -contains 'DriveLetter') { $filters['DriveLetter'] = [string]$DriveLetter }
    $wql += ConvertTo-WqlFilter -Filters $filters

    return Send-BrokerQuery -Namespace 'ROOT\Microsoft\Windows\Storage' -Query $wql `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/Microsoft/Windows/Storage/MSFT_Partition'
}

function Get-PhysicalDisk {
    [CmdletBinding()]
    param(
        [string]$FriendlyName,
        [string]$SerialNumber,
        [string]$MediaType
    )

    $wql = 'SELECT * FROM MSFT_PhysicalDisk'
    $filters = @{}
    if ($FriendlyName) { $filters['FriendlyName'] = $FriendlyName }
    if ($SerialNumber) { $filters['SerialNumber'] = $SerialNumber }
    if ($MediaType) { $filters['MediaType'] = $MediaType }
    $wql += ConvertTo-WqlFilter -Filters $filters

    return Send-BrokerQuery -Namespace 'ROOT\Microsoft\Windows\Storage' -Query $wql `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/Microsoft/Windows/Storage/MSFT_PhysicalDisk'
}

function Get-StorageReliabilityCounter {
    [CmdletBinding()]
    param(
        [Parameter(ValueFromPipeline = $true)]
        [Alias('Disk', 'PhysicalDisk')]
        [object]$InputObject,
        [string]$ObjectId,
        [string]$UniqueId,
        [string]$DeviceId
    )

    process {
        $wql = 'SELECT * FROM MSFT_StorageReliabilityCounter'
        $filters = @{}
        if ($InputObject) {
            if ($null -ne $InputObject.ObjectId) {
                $filters['ObjectId'] = $InputObject.ObjectId
            }
            if ($null -ne $InputObject.UniqueId) {
                $filters['UniqueId'] = $InputObject.UniqueId
            }
            if ($null -ne $InputObject.DeviceId) {
                $filters['DeviceId'] = $InputObject.DeviceId
            }
        }
        if ($PSBoundParameters.ContainsKey('ObjectId')) {
            $filters['ObjectId'] = $ObjectId
        }
        if ($PSBoundParameters.ContainsKey('UniqueId')) {
            $filters['UniqueId'] = $UniqueId
        }
        if ($PSBoundParameters.ContainsKey('DeviceId')) {
            $filters['DeviceId'] = $DeviceId
        }
        $wql += ConvertTo-WqlFilter -Filters $filters

        Send-BrokerQuery -Namespace 'ROOT\Microsoft\Windows\Storage' -Query $wql `
            -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/Microsoft/Windows/Storage/MSFT_StorageReliabilityCounter'
    }
}

function Get-Volume {
    [CmdletBinding()]
    param(
        [Parameter(Position = 0)]
        [char]$DriveLetter,
        [string]$FileSystemLabel,
        [string]$FileSystem
    )

    $wql = 'SELECT * FROM MSFT_Volume'
    $filters = @{}
    if ($PSBoundParameters.Keys -contains 'DriveLetter') { $filters['DriveLetter'] = [string]$DriveLetter }
    if ($FileSystemLabel) { $filters['FileSystemLabel'] = $FileSystemLabel }
    if ($FileSystem) { $filters['FileSystem'] = $FileSystem }
    $wql += ConvertTo-WqlFilter -Filters $filters

    return Send-BrokerQuery -Namespace 'ROOT\Microsoft\Windows\Storage' -Query $wql `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/Microsoft/Windows/Storage/MSFT_Volume'
}

#endregion

#region ROOT\Microsoft\Windows\TaskScheduler

function Get-ScheduledTask {
    [CmdletBinding()]
    param(
        [Parameter(Position = 0)]
        [string]$TaskName,
        [string]$TaskPath,
        [ValidateSet('Ready', 'Disabled', 'Running')]
        [string]$State
    )

    $wql = 'SELECT * FROM MSFT_ScheduledTask'
    $filters = @{}
    if ($TaskName) { $filters['TaskName'] = $TaskName }
    if ($TaskPath) { $filters['TaskPath'] = $TaskPath }
    if ($State) {
        $stateMap = @{
            'Disabled' = 1
            'Ready' = 3
            'Running' = 4
        }
        $filters['State'] = $stateMap[$State]
    }
    $wql += ConvertTo-WqlFilter -Filters $filters

    $response = Send-BrokerQuery -Namespace 'ROOT\Microsoft\Windows\TaskScheduler' -Query $wql `
        -IncludeMetadata
    if ($null -eq $response) {
        return @()
    }

    $results = @($response.rows | Where-Object { $null -ne $_ })
    foreach ($row in $results) {
        try { $row.PSObject.TypeNames.Insert(0, 'Microsoft.Management.Infrastructure.CimInstance#ROOT/Microsoft/Windows/TaskScheduler/MSFT_ScheduledTask') } catch {}
    }
    $truncatedProperty = $response.PSObject.Properties['truncated']
    if ($null -ne $truncatedProperty -and $truncatedProperty.Value) {
        Write-Warning "Scheduled task results truncated at $($results.Count) entries; additional matching tasks were omitted. Use -TaskName or -TaskPath to narrow the query."
    }
    return $results
}

function Get-ScheduledTaskInfo {
    [CmdletBinding()]
    param(
        [Parameter(Position = 0)]
        [string]$TaskName,
        [Parameter(Position = 1)]
        [string]$TaskPath,
        [Parameter(ValueFromPipeline = $true)]
        [object]$InputObject
    )

    process {
        $wql = 'SELECT * FROM MSFT_TaskDynamicInfo'
        $filters = @{}
        if ($InputObject) {
            if ($null -ne $InputObject.TaskName) {
                $filters['TaskName'] = $InputObject.TaskName
            }
            if ($null -ne $InputObject.TaskPath) {
                $filters['TaskPath'] = $InputObject.TaskPath
            }
        }
        if ($PSBoundParameters.ContainsKey('TaskName')) {
            $filters['TaskName'] = $TaskName
        }
        if ($PSBoundParameters.ContainsKey('TaskPath')) {
            $filters['TaskPath'] = $TaskPath
        }
        $wql += ConvertTo-WqlFilter -Filters $filters

        Send-BrokerQuery -Namespace 'ROOT\Microsoft\Windows\TaskScheduler' -Query $wql `
            -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/Microsoft/Windows/TaskScheduler/MSFT_TaskDynamicInfo'
    }
}

#endregion

#region ROOT\Microsoft\Windows\Defender

function Get-MpComputerStatus {
    [CmdletBinding()]
    param()

    return Send-BrokerQuery -Namespace 'ROOT\Microsoft\Windows\Defender' `
        -Query 'SELECT * FROM MSFT_MpComputerStatus' `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/Microsoft/Windows/Defender/MSFT_MpComputerStatus'
}

function Get-MpPreference {
    [CmdletBinding()]
    param()

    return Send-BrokerQuery -Namespace 'ROOT\Microsoft\Windows\Defender' `
        -Query 'SELECT * FROM MSFT_MpPreference' `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/Microsoft/Windows/Defender/MSFT_MpPreference'
}

function Get-MpThreat {
    [CmdletBinding()]
    param(
        [uint32]$ThreatID
    )

    $wql = 'SELECT * FROM MSFT_MpThreat'
    $filters = @{}
    if ($PSBoundParameters.Keys -contains 'ThreatID') { $filters['ThreatID'] = $ThreatID }
    $wql += ConvertTo-WqlFilter -Filters $filters

    return Send-BrokerQuery -Namespace 'ROOT\Microsoft\Windows\Defender' `
        -Query $wql `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/Microsoft/Windows/Defender/MSFT_MpThreat'
}

function Get-MpThreatDetection {
    [CmdletBinding()]
    param()

    return Send-BrokerQuery -Namespace 'ROOT\Microsoft\Windows\Defender' `
        -Query 'SELECT * FROM MSFT_MpThreatDetection' `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/Microsoft/Windows/Defender/MSFT_MpThreatDetection'
}

#endregion
#region ROOT\Microsoft\Windows\SMB

function Get-SmbClientConfiguration {
    [CmdletBinding()]
    param()

    # MSFT_SmbClientConfiguration enumerates as empty; the real cmdlet calls its
    # GetConfiguration method, which the broker doesn't support.
    Write-Error -Message 'Get-SmbClientConfiguration is not supported in this environment.' `
        -ErrorId 'SmbClientConfigurationNotSupported' -Category NotImplemented
}

function Get-SmbShare {
    [CmdletBinding()]
    param(
        [Parameter(Position = 0)]
        [string]$Name,
        [string]$ScopeName
    )

    $wql = 'SELECT * FROM MSFT_SmbShare'
    $filters = @{}
    if ($Name) { $filters['Name'] = $Name }
    if ($ScopeName) { $filters['ScopeName'] = $ScopeName }
    $wql += ConvertTo-WqlFilter -Filters $filters

    return Send-BrokerQuery -Namespace 'ROOT\Microsoft\Windows\SMB' -Query $wql `
        -PSTypeNameHint 'Microsoft.Management.Infrastructure.CimInstance#ROOT/Microsoft/Windows/SMB/MSFT_SmbShare'
}

#endregion
# 